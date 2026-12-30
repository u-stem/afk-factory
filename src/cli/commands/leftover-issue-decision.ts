import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import { itemNotFound } from "@/cli/commands/shared";
import { advise, type Context, printSuccess } from "@/cli/context";
import { failure } from "@/cli/errors";
import { createItemResolver, nameOf } from "@/cli/resolve";
import {
  LEFTOVER_ISSUE_CONFLICT_TEXTS,
  type LeftoverIssueConflict,
} from "@/shared/action-conflict-text";
import { COMMAND_NAME } from "@/shared/app-name";

// 断られたときの、次にすることの案内。
function conflictHint(reason: LeftoverIssueConflict, number: number): string {
  switch (reason) {
    case "issue_not_decidable":
      return `何も変えていません。${COMMAND_NAME} show ${number} で今の状態を読んでください。`;
    case "issue_in_other_repository":
      return `何も変えていません。閉じるなら GitHub で、残すなら ${COMMAND_NAME} keep-issue ${number} です。`;
  }
}

async function runClose(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(closeIssueCommand, args.positionals);
  const { item, name } = await decide(ref, "close", context);
  // 閉じるのは、サーバーの見張りである。まだ閉じていないので、閉じたとは言わない。
  printSuccess(context, `${name}の元の Issue を閉じる依頼を受け付けました。`);
  advise(
    context,
    `閉じ終えると知らせが消えます。${COMMAND_NAME} show ${item.number} で確認してください。`,
  );
}

async function runKeep(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(keepIssueCommand, args.positionals);
  const { name } = await decide(ref, "keep", context);
  printSuccess(
    context,
    `${name}の元の Issue を開いたまま残します。今後は知らせません。`,
  );
}

// 選んだことをサーバーに送る。断られたら、理由を添えて終える。
async function decide(ref: string, action: "close" | "keep", context: Context) {
  const item = await createItemResolver(context.api).resolve(ref);
  const result = await context.api.decideLeftoverIssue(item.id, action);
  switch (result.kind) {
    case "not_found":
      throw itemNotFound();
    case "conflict":
      throw failure(
        LEFTOVER_ISSUE_CONFLICT_TEXTS[result.reason],
        conflictHint(result.reason, item.number),
      );
    case "ok":
      return { item, name: nameOf(item) };
  }
}

/** マージの後に残った元の Issue を、ファクトリーに閉じさせるコマンド。 */
export const closeIssueCommand: CommandSpec = {
  name: "close-issue",
  group: "状態を変える",
  summary: "マージの後に残った元の Issue を閉じる",
  positionals: [{ name: "タスク", candidates: "done-item" }],
  options: {},
  examples: [
    [
      `${COMMAND_NAME} close-issue 16`,
      "入れなかった部分を読んで、元の Issue を閉じてよいと決めた",
    ],
  ],
  run: runClose,
};

/** マージの後に残った元の Issue を、開いたまま残し、もう知らせないようにするコマンド。 */
export const keepIssueCommand: CommandSpec = {
  name: "keep-issue",
  group: "状態を変える",
  summary: "マージの後に残った元の Issue を残し、今後は知らせない",
  positionals: [{ name: "タスク", candidates: "done-item" }],
  options: {},
  examples: [
    [
      `${COMMAND_NAME} keep-issue 16`,
      "残りの作業があるので、元の Issue を開いておく",
    ],
  ],
  run: runKeep,
};
