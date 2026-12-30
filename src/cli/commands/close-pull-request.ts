import {
  type CommandSpec,
  type OptionSpec,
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
import { type CliError, failure, usageError } from "@/cli/errors";
import { excerpt } from "@/cli/lib/text";
import { CLOSE_PULL_REQUEST_TEXTS } from "@/shared/action-conflict-text";
import type { CloseReason } from "@/shared/api-types";
import { COMMAND_NAME } from "@/shared/app-name";
import { CLOSE_REASONS } from "@/shared/close-reason-text";

/**
 * PR を閉じる2つのコマンド(`close-and-retry`、`close-and-cancel`)が持つオプション。
 *
 * どちらも、閉じた理由と、人が確かめた PR の番号を、必ず渡す。
 */
export const CLOSE_PULL_REQUEST_OPTIONS = {
  reason: {
    type: "string",
    value: "理由",
    // 日本語の名前は、補完の説明と、渡し忘れや誤りの文に出す。ヘルプの1行(80桁)には、5つの名前と一緒に収まらない。
    description: `理由（必須）: ${CLOSE_REASONS.join("、")}`,
    candidates: CLOSE_REASON_CHOICES,
  },
  // 補完は出さない。番号は、閉じると決めた PR を、打つ人が確かめて書くためのもの。サーバーが埋めると、確かめにならない。
  pr: {
    type: "string",
    value: "番号",
    numeric: true,
    description: `閉じる PR の番号（必須。${COMMAND_NAME} show の「PR」の行）`,
  },
} as const satisfies Readonly<Record<string, OptionSpec>>;

// `--pr` の値を、PR の番号として読む。正の整数だけを受ける。
function parsePrNumber(text: string): number {
  const number = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(number) || number < 1) {
    throw usageError(
      `PR の番号は 1 以上の整数にしてください: ${excerpt(text)}`,
      `番号は ${COMMAND_NAME} show <タスク> の「PR」の行にあります。`,
    );
  }
  return number;
}

/**
 * タスクの指定と、`--reason` と `--pr` を読む。
 *
 * @param command 読むコマンド。タスクの指定の名前に使う。
 * @param args 解いた引数。
 * @returns タスクの指定と、閉じた理由と、PR の番号。
 * @throws {CliError} タスクの指定がないとき、理由か番号を渡していないか読めないとき(使い方の誤り)。
 */
export function readClosingArguments(
  command: CommandSpec,
  args: ParsedArgs,
): {
  readonly ref: string;
  readonly reason: CloseReason;
  readonly prNumber: number;
} {
  const ref = takeOne(command, args.positionals);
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
      `--pr で渡します。番号は ${COMMAND_NAME} show ${ref} の「PR」の行にあります。`,
    );
  }
  return { ref, reason, prNumber: parsePrNumber(prText) };
}

/**
 * PR を閉じられなかった結果と、タスクがなかった結果を、失敗にする。2つのコマンドが、同じ文で終える。
 *
 * @param kind 結果の種類。`not_found` はタスクがないこと、`close_failed` は gh が PR を閉じさせなかったこと、`close_unconfirmed` は gh が終わりを返さず、閉じたか分からないこと。
 * @returns 投げる失敗。
 */
export function closeFailureOf(
  kind: "not_found" | "close_failed" | "close_unconfirmed",
): CliError {
  switch (kind) {
    case "not_found":
      return itemNotFound();
    case "close_failed":
      return failure(
        CLOSE_PULL_REQUEST_TEXTS.closeFailed,
        "何も変えていません。gh のログインと接続を確認してもう一度試してください。",
      );
    case "close_unconfirmed":
      return failure(
        CLOSE_PULL_REQUEST_TEXTS.closeUnconfirmed,
        CLOSE_PULL_REQUEST_TEXTS.closeUnconfirmedNext,
      );
  }
}
