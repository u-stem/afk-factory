import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import { itemNotFound } from "@/cli/commands/shared";
import { type Context, printSuccess } from "@/cli/context";
import { failure } from "@/cli/errors";
import { createItemResolver, nameOf } from "@/cli/resolve";
import { AUDIT_REQUEST_CONFLICT_TEXTS } from "@/shared/action-conflict-text";
import { COMMAND_NAME } from "@/shared/app-name";
import { workItemRef } from "@/shared/work-item-ref";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(requestAuditCommand, args.positionals);
  const item = await createItemResolver(context.api).resolve(ref);
  const result = await context.api.requestAudit(item.id);
  switch (result.kind) {
    case "not_found":
      throw itemNotFound();
    case "conflict":
      throw failure(
        AUDIT_REQUEST_CONFLICT_TEXTS[result.reason],
        `何も追加していません。${COMMAND_NAME} show ${item.number} で今の状態を読んでください。`,
      );
    case "ok":
      printSuccess(
        context,
        `${nameOf(item)}の PR の監査を ${workItemRef(result.number)} として追加しました。`,
      );
  }
}

/** 完了したタスクの、マージした PR の監査を、人が頼むコマンド。 */
export const requestAuditCommand: CommandSpec = {
  name: "request-audit",
  group: "状態を変える",
  summary: "完了したタスクのマージした PR の監査を依頼する",
  positionals: [{ name: "タスク", candidates: "done-item" }],
  options: {},
  examples: [
    [`${COMMAND_NAME} request-audit 16`, "16 番のタスクの PR を監査する"],
  ],
  run,
};
