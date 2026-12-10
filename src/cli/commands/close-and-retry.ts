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
import { type CliError, failure, usageError } from "@/cli/errors";
import { excerpt } from "@/cli/lib/text";
import { createItemResolver, nameOf } from "@/cli/resolve";
import {
  CLOSE_AND_RETRY_TEXTS,
  type CloseAndRetryConflict,
} from "@/shared/action-conflict-text";
import { CLOSE_REASONS } from "@/shared/close-reason-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";

// `--pr` の値を、PR の番号として読む。正の整数だけを受ける。
function parsePrNumber(text: string): number {
  const number = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(number) || number < 1) {
    throw usageError(
      `PR の番号は、1 以上の整数にしてください: ${excerpt(text)}`,
      "番号は、afkctl show <項目> の「PR」の行にあります。",
    );
  }
  return number;
}

// 409 の断られ方を、失敗の文にする。PR を閉じた後に止まったときだけ、PR は閉じている。ほかの理由は、何も閉じる前に断られている。
function conflictFailure(
  reason: CloseAndRetryConflict,
  itemNumber: number,
  statusLabel: string,
): CliError {
  switch (reason) {
    case "closed_not_retryable":
      return failure(
        CLOSE_AND_RETRY_TEXTS.closed,
        `項目は中止になっています。やり直すには: afkctl retry ${itemNumber}`,
      );
    case "closed_not_finished":
      return failure(
        CLOSE_AND_RETRY_TEXTS.closedNotFinished,
        CLOSE_AND_RETRY_TEXTS.closedNotFinishedNext,
      );
    case "pr_changed":
      return failure(
        CLOSE_AND_RETRY_TEXTS.prChanged,
        `何も閉じていません。afkctl show ${itemNumber} で、今の PR を確かめてください。`,
      );
    case "refused":
      return failure(CLOSE_AND_RETRY_TEXTS.refused, `今の状態: ${statusLabel}`);
  }
}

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
  const prText = stringOption(args, "pr");
  if (prText === undefined) {
    throw usageError(
      "閉じる PR の番号を渡してください。",
      `--pr で渡します。番号は、afkctl show ${ref} の「PR」の行にあります。`,
    );
  }
  const prNumber = parsePrNumber(prText);
  const item = await createItemResolver(context.api).resolve(ref);
  const result = await context.api.closeAndRetry(item.id, reason, prNumber);
  switch (result.kind) {
    case "not_found":
      throw itemNotFound();
    case "close_failed":
      throw failure(
        CLOSE_AND_RETRY_TEXTS.closeFailed,
        "何も変えていません。gh のログインと接続を確かめて、もう一度試してください。",
      );
    case "close_unconfirmed":
      throw failure(
        CLOSE_AND_RETRY_TEXTS.closeUnconfirmed,
        CLOSE_AND_RETRY_TEXTS.closeUnconfirmedNext,
      );
    case "conflict":
      throw conflictFailure(
        result.reason,
        item.number,
        STATUS_LABELS[item.status],
      );
    case "ok":
      println(
        context,
        `${nameOf(item)}の PR を閉じ、やり直します。待機中に戻しました。`,
      );
      advise(context, "閉じた PR とブランチは、GitHub に残ります。");
  }
}

/** PR の確認待ちの項目の PR を閉じて、最初からやり直すコマンド。 */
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
    // 補完は出さない。番号は、閉じると決めた PR を、打つ人が確かめて書くためのもの。サーバーが埋めると、確かめにならない。
    pr: {
      type: "string",
      value: "番号",
      numeric: true,
      description: "閉じる PR の番号（必須。afkctl show の「PR」の行）",
    },
  },
  examples: [
    [
      "afkctl close-and-retry 16 --pr 42 --reason approach",
      "PR を閉じて、新しいブランチで作り直す",
    ],
  ],
  run,
};
