import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import { itemNotFound } from "@/cli/commands/shared";
import { type Context, println } from "@/cli/context";
import { failure } from "@/cli/errors";
import { createItemResolver, nameOf } from "@/cli/resolve";
import {
  COMPLETE_NO_CHANGE_CONFLICT_TEXTS,
  type CompleteNoChangeConflict,
} from "@/shared/action-conflict-text";
import type { WorkItemStatus } from "@/shared/api-types";
import { STATUS_LABELS } from "@/shared/work-item-labels";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(completeNoChangeCommand, args.positionals);
  const item = await createItemResolver(context.api).resolve(ref);
  const detail = await context.api.getWorkItem(item.id);
  if (detail === undefined) throw itemNotFound();
  // 詳細が見せた止まりを送る。サーバーが、今の止まりと突き合わせる。
  const request = detail.inputRequest;
  if (request === null) {
    throw failure(
      COMPLETE_NO_CHANGE_CONFLICT_TEXTS.not_completable,
      `今の状態: ${STATUS_LABELS[detail.status]}`,
    );
  }
  if (request.state === "queued") {
    throw failure(
      COMPLETE_NO_CHANGE_CONFLICT_TEXTS.not_completable,
      "補足は受け取り済みです。実行の枠が空くと、続きを始めます。",
    );
  }
  const result = await context.api.completeNoChange(item.id, request.id);
  switch (result.kind) {
    case "not_found":
      throw itemNotFound();
    case "conflict":
      throw failure(
        COMPLETE_NO_CHANGE_CONFLICT_TEXTS[result.reason],
        conflictHint(result.reason, item.number, detail.status),
      );
    case "ok":
      println(context, `${nameOf(item)}を、変更不要で完了にしました。`);
  }
}

// 断られたときの、次にすることの案内。
function conflictHint(
  reason: CompleteNoChangeConflict,
  number: number,
  status: WorkItemStatus,
): string {
  switch (reason) {
    case "input_request_changed":
      return `何も変えていません。afkctl show ${number} で、今の止まりを読んでください。`;
    case "work_changed":
      return `何も変えていません。生かすときは afkctl continue ${number}、捨てるときは afkctl cancel ${number} です。`;
    case "not_completable":
      return `今の状態: ${STATUS_LABELS[status]}`;
  }
}

/** 手つかずで止まった入力待ちの項目を、変更不要で完了にするコマンド。 */
export const completeNoChangeCommand: CommandSpec = {
  name: "complete-no-change",
  group: "状態を変える",
  summary: "入力待ちの項目を、変更不要で完了にする",
  positionals: [{ name: "項目", candidates: "awaiting-input-item" }],
  options: {},
  examples: [
    [
      "afkctl complete-no-change 16",
      "エージェントが、すでに解消済みと結論して止まった項目を、完了にする",
    ],
  ],
  run,
};
