import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import { itemNotFound } from "@/cli/commands/shared";
import { type Context, println, printSuccess } from "@/cli/context";
import { failure } from "@/cli/errors";
import { createItemResolver, nameOf } from "@/cli/resolve";
import { COMMAND_NAME } from "@/shared/app-name";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(markIssueSeenCommand, args.positionals);
  const item = await createItemResolver(context.api).resolve(ref);
  // 知らせがあるかを先に読む。ないのに「確認済みにしました」と言わないため。読んだ変化の時刻を送るので、その後に付いた変化は消えない。
  const detail = await context.api.getWorkItem(item.id);
  if (detail === undefined) throw itemNotFound();
  if (detail.issue === null) {
    throw failure(
      `${nameOf(item)}は、GitHub の Issue から追加したタスクではありません。`,
      "元の Issue の変更を確認できるのは、Issue から追加したタスクだけです。",
    );
  }
  const { changes } = detail.issue;
  if (changes === null) {
    println(
      context,
      `${nameOf(item)}に、確認する元の Issue の変更はありません。`,
    );
    return;
  }
  const result = await context.api.acknowledgeIssueChanges(
    item.id,
    changes.latestAt,
  );
  if (result.kind === "not_found") throw itemNotFound();
  printSuccess(
    context,
    `${nameOf(item)}の元の Issue の変更を確認済みにしました。`,
  );
}

/** 元の Issue の本文の編集とコメントの追加を、人が確かめて確認済みにするコマンド。 */
export const markIssueSeenCommand: CommandSpec = {
  name: "mark-issue-seen",
  group: "状態を変える",
  summary: "元の Issue の変更の知らせを、確認済みにする",
  positionals: [{ name: "タスク", candidates: "item" }],
  options: {},
  examples: [
    [
      `${COMMAND_NAME} mark-issue-seen 16`,
      "元の Issue の編集とコメントを GitHub で読んだので、知らせを消す",
    ],
  ],
  run,
};
