import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import { itemNotFound } from "@/cli/commands/shared";
import { type Context, println } from "@/cli/context";
import { createItemResolver, nameOf } from "@/cli/resolve";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(markMergeSeenCommand, args.positionals);
  const item = await createItemResolver(context.api).resolve(ref);
  // 問題があるかを先に読む。ないのに「確認済みにしました」と言わないため。読んだ問題を送るので、その後に増えた問題は消えない。
  const detail = await context.api.getWorkItem(item.id);
  if (detail === undefined) throw itemNotFound();
  const { postMerge } = detail;
  if (postMerge === null || postMerge.seen) {
    println(
      context,
      `${nameOf(item)}に、確認するマージの後の問題はありません。`,
    );
    return;
  }
  const result = await context.api.acknowledgePostMergeProblem(
    item.id,
    postMerge.problem,
  );
  if (result.kind === "not_found") throw itemNotFound();
  println(context, `${nameOf(item)}のマージの後の問題を確認済みにしました。`);
}

/** マージの後の問題(CI の失敗と revert)を、人が確かめて確認済みにするコマンド。 */
export const markMergeSeenCommand: CommandSpec = {
  name: "mark-merge-seen",
  group: "状態を変える",
  summary: "マージの後の問題の知らせを、確認済みにする",
  positionals: [{ name: "項目", candidates: "item" }],
  options: {},
  examples: [
    [
      "afkctl mark-merge-seen 16",
      "マージの後の失敗を GitHub で確かめたので、知らせを消す",
    ],
  ],
  run,
};
