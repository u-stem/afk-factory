import type { FailureKind } from "@/shared/api-types";
import {
  BUDGET_USED_UP_DETAIL_PREFIX,
  failedCheckHeader,
  FIX_NOT_STARTED_DETAIL_PREFIX,
  NO_COMMITS_DETAIL,
} from "@/shared/run-failure-text";

// 見つけた問題の前に、ファクトリーが書く最初の文の頭。この文は、知らせの帯が言うので、箱に出さない。
const FACTORY_SENTENCE_PREFIXES = [
  FIX_NOT_STARTED_DETAIL_PREFIX,
  BUDGET_USED_UP_DETAIL_PREFIX,
];

// 詳細の先頭にある、ファクトリーの最初の文を、段落ごと省く。文の後に問題が続かないときは、省かない。
function withoutFactorySentence(detail: string): {
  readonly rest: string;
  readonly cut: boolean;
} {
  const startsWithSentence = FACTORY_SENTENCE_PREFIXES.some((prefix) =>
    detail.startsWith(prefix),
  );
  const end = detail.indexOf("\n\n");
  return startsWithSentence && end !== -1
    ? { rest: detail.slice(end + 2), cut: true }
    : { rest: detail, cut: false };
}

/** 失敗の詳細の箱に出すもの。`no_output` は、通らなかった検証が何も出力しなかったこと。 */
export type FailureOutput = { readonly output: string } | "no_output";

/**
 * 失敗した実行の詳細のうち、箱に入れて出す出力を決める。
 *
 * 見つけた問題の前に、ファクトリーが書く最初の文(直しを始めなかった訳と、使い切った金額の上限)は、知らせの帯が同じことを言うときだけ(`bandSaysFactorySentence`)、箱に出さない。
 * 帯が言わない回(前の回、失敗のタスク、答えた後のタスク)では、文が、画面のどこにも残らなくなるので、出す。
 * 文の後に問題が続かないときも、その文を出す。
 * ファクトリーの文を省いた後に、検証が何も出力していなかったときは、箱を出さない。文が理由を言い、空の箱は壊れて見えるため。
 * 通らなかった検証が分かり、詳細がその検証の見出しの行で始まるときは、見出しの後の出力だけを出す。省いた行の数を言う先頭の1行(`outputTail`)は、出力の一部なので、そのまま出す。
 * 見出しの行は、サーバーの `src/server/application/run-work-item-verify.ts` が付ける。
 * `runChecks` が改行のない見出しを書き、`problemText` が、改行と出力をつなぐ。
 * 名前は「通らなかった検証」として別に出すので、見出しを箱に重ねないため。
 * ほかの問題が先に並ぶなど、見出しで始まらない詳細は、そのまま出す。
 * 種類が `no_commits` で、詳細がサーバーの固定文(`NO_COMMITS_DETAIL`)と同じときは、出さない。知らせの帯が同じことを日本語で言っているため。
 * 修正の実行の別の固定文は、情報を持つので、出す。
 * 保存してある詳細は、サーバーの記録のまま変えない。
 *
 * @param run 実行の、失敗の種類と、通らなかった検証の名前と、失敗の詳細。
 * @param bandSaysFactorySentence 知らせの帯が、この回の止まった理由を言っているか。真のときだけ、ファクトリーの最初の文を省く。
 * @returns 箱に出す出力。検証が空白しか出力しなかったときは `no_output`(ファクトリーの文を省いたときは null)。詳細がないときと、出さない固定文のときも null。
 */
export function failureOutput(
  run: {
    readonly failureKind: FailureKind | null;
    readonly failedCheck: string | null;
    readonly failureDetail: string | null;
  },
  bandSaysFactorySentence = false,
): FailureOutput | null {
  const { failureKind, failedCheck, failureDetail } = run;
  if (failureDetail === null) return null;
  // 何もコミットしなかったことを言う固定文だけの詳細は、知らせの帯と同じことを言うので、出さない。
  if (failureKind === "no_commits" && failureDetail === NO_COMMITS_DETAIL) {
    return null;
  }
  const { rest, cut } = bandSaysFactorySentence
    ? withoutFactorySentence(failureDetail)
    : { rest: failureDetail, cut: false };
  const header = failedCheck === null ? null : failedCheckHeader(failedCheck);
  if (header === null || !rest.startsWith(header)) {
    return { output: rest };
  }
  const output = rest.slice(header.length);
  if (output.trim() !== "") return { output };
  return cut ? null : "no_output";
}
