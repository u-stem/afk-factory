import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import {
  itemNotFound,
  resolveSeenRun,
  RUN_OPTION,
} from "@/cli/commands/shared";
import { type Context, printSuccess } from "@/cli/context";
import { failure } from "@/cli/errors";
import { nameOf } from "@/cli/resolve";
import {
  REVIEW_POST_CONFLICT_TEXTS,
  REVIEW_POST_READ_FAILED_TEXT,
} from "@/shared/action-conflict-text";
import { COMMAND_NAME } from "@/shared/app-name";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(postReviewCommand, args.positionals);
  const { item, runId } = await resolveSeenRun(args, context, ref);
  const result = await context.api.requestReviewPost(item.id, runId);
  switch (result.kind) {
    case "not_found":
      throw itemNotFound();
    case "read_failed":
      throw failure(
        REVIEW_POST_READ_FAILED_TEXT,
        "何も変えていません。しばらくしてから、もう一度試してください。",
      );
    case "conflict":
      throw failure(
        REVIEW_POST_CONFLICT_TEXTS[result.reason],
        result.reason === "head_moved"
          ? `何も変えていません。やり直すには ${COMMAND_NAME} retry ${item.number} を実行してください。`
          : `何も変えていません。${COMMAND_NAME} show ${item.number} で今の状態を読んでください。`,
      );
    case "ok":
      printSuccess(
        context,
        `${nameOf(item)}の投稿を受け付けました。サーバーが次の回に GitHub へ書きます。`,
      );
  }
}

/** 投稿していないレビューを、人が結果を読んで、あとから GitHub に投稿するよう頼むコマンド。 */
export const postReviewCommand: CommandSpec = {
  name: "post-review",
  group: "状態を変える",
  summary: "投稿していないレビューを GitHub に投稿する",
  positionals: [{ name: "タスク", candidates: "item" }],
  options: { run: RUN_OPTION },
  examples: [
    [
      `${COMMAND_NAME} post-review 16 --run 1`,
      "1回目のレビューを読んだので、GitHub に投稿するよう依頼する",
    ],
  ],
  run,
};
