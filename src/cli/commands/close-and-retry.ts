import {
  type CommandSpec,
  type ParsedArgs,
  stringOption,
  takeOne,
} from "@/cli/command";
import {
  CLOSE_REASON_CHOICES,
  CLOSE_REASON_LIST,
  itemNotFound,
  parseCloseReason,
} from "@/cli/commands/shared";
import { advise, type Context, println } from "@/cli/context";
import { failure, usageError } from "@/cli/errors";
import { createItemResolver, nameOf } from "@/cli/resolve";
import { CLOSE_AND_RETRY_TEXTS } from "@/shared/action-conflict-text";
import { CLOSE_REASONS } from "@/shared/close-reason-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOne(closeAndRetryCommand, args.positionals);
  const reasonText = stringOption(args, "reason");
  if (reasonText === undefined) {
    throw usageError(
      "PR を閉じた理由を渡してください。",
      `--reason で渡します: ${CLOSE_REASON_LIST}`,
    );
  }
  const reason = parseCloseReason(reasonText);
  const item = await createItemResolver(context.api).resolve(ref);
  const result = await context.api.closeAndRetry(item.id, reason);
  switch (result.kind) {
    case "not_found":
      throw itemNotFound();
    case "close_failed":
      throw failure(
        CLOSE_AND_RETRY_TEXTS.closeFailed,
        "何も変えていません。gh のログインと接続を確かめて、もう一度試してください。",
      );
    case "conflict":
      // PR を閉じた後に止まったときだけ、項目は中止になっている。ほかの理由は、何も閉じる前に断られている。
      throw result.reason === "not_retryable"
        ? failure(
            CLOSE_AND_RETRY_TEXTS.closed,
            `項目は中止になっています。やり直すには: afkctl retry ${item.number}`,
          )
        : failure(
            CLOSE_AND_RETRY_TEXTS.refused,
            `今の状態: ${STATUS_LABELS[item.status]}`,
          );
    case "ok":
      println(
        context,
        `${nameOf(item)}の PR を閉じ、やり直します。待機中に戻しました。`,
      );
      advise(context, "閉じた PR とブランチは、GitHub に残ります。");
  }
}

/** 確認待ちの項目の PR を閉じて、最初からやり直すコマンド。 */
export const closeAndRetryCommand: CommandSpec = {
  name: "close-and-retry",
  group: "状態を変える",
  summary: "確認待ちの PR を閉じて、最初からやり直す",
  positionals: [{ name: "項目", candidates: "in-review-item" }],
  options: {
    reason: {
      type: "string",
      value: "理由",
      // 日本語の名前は、補完の説明と、渡し忘れや誤りの文に出す。ヘルプの1行(80 桁)には、5つの名前と一緒に収まらない。
      description: `理由（必須）: ${CLOSE_REASONS.join("、")}`,
      candidates: CLOSE_REASON_CHOICES,
    },
  },
  examples: [
    [
      "afkctl close-and-retry 16 --reason approach",
      "PR を閉じて、新しいブランチで作り直す",
    ],
  ],
  run,
};
