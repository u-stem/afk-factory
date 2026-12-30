import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import { itemNotFound } from "@/cli/commands/shared";
import { type Context, printSuccess } from "@/cli/context";
import { failure } from "@/cli/errors";
import { createItemResolver, nameOf } from "@/cli/resolve";
import {
  REREVIEW_CONFLICT_TEXTS,
  REVIEW_POST_READ_FAILED_TEXT,
} from "@/shared/action-conflict-text";
import { COMMAND_NAME } from "@/shared/app-name";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(requestRereviewCommand, args.positionals);
  const item = await createItemResolver(context.api).resolve(ref);
  const result = await context.api.requestRereview(item.id);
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
        REREVIEW_CONFLICT_TEXTS[result.reason],
        `何も変えていません。${COMMAND_NAME} show ${item.number} で今の状態を読んでください。`,
      );
    case "ok":
      printSuccess(
        context,
        `${nameOf(item)}を着手待ちに戻しました。もう一度レビューします。`,
      );
  }
}

/** 細かい指摘だけだったので省いた再レビューを、人が頼むコマンド。 */
export const requestRereviewCommand: CommandSpec = {
  name: "request-rereview",
  group: "状態を変える",
  summary: "直しが軽くて省いた再レビューを始める",
  positionals: [{ name: "タスク", candidates: "done-item" }],
  options: {},
  examples: [
    [
      `${COMMAND_NAME} request-rereview 16`,
      "16 番のレビューのタスクを、もう一度レビューする",
    ],
  ],
  run,
};
