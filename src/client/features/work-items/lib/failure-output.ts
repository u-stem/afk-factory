import type { FailureKind } from "@/shared/api-types";
import { NO_COMMITS_DETAIL } from "@/shared/run-failure-text";

/** 失敗の詳細の箱に出すもの。`no_output` は、通らなかった検証が何も出力しなかったこと。 */
export type FailureOutput = { readonly output: string } | "no_output";

/**
 * 失敗した実行の詳細のうち、箱に入れて出す出力を決める。
 *
 * 通らなかった検証が分かり、詳細がその検証の見出しの行で始まるときは、見出しの後の出力だけを出す。省いた行の数を言う先頭の1行(`outputTail`)は、出力の一部なので、そのまま出す。
 * 見出しの行は、サーバーの `src/server/application/run-work-item-verify.ts`(`findProblems`)が付ける。
 * 名前は「通らなかった検証」として別に出すので、見出しを箱に重ねないため。
 * ほかの問題が先に並ぶなど、見出しで始まらない詳細は、そのまま出す。
 * 種類が `no_commits` で、詳細がサーバーの固定文(`NO_COMMITS_DETAIL`)と同じときは、出さない。知らせの帯が同じことを日本語で言っているため。
 * 修正の実行の別の固定文は、情報を持つので、出す。
 * 保存してある詳細は、サーバーの記録のまま変えない。
 *
 * @param run 実行の、失敗の種類と、通らなかった検証の名前と、失敗の詳細。
 * @returns 箱に出す出力。検証が空白しか出力しなかったときは `no_output`。詳細がないときと、出さない固定文のときは null。
 */
export function failureOutput(run: {
  readonly failureKind: FailureKind | null;
  readonly failedCheck: string | null;
  readonly failureDetail: string | null;
}): FailureOutput | null {
  const { failureKind, failedCheck, failureDetail } = run;
  if (failureDetail === null) return null;
  // 何もコミットしなかったことを言う固定文だけの詳細は、知らせの帯と同じことを言うので、出さない。
  if (failureKind === "no_commits" && failureDetail === NO_COMMITS_DETAIL) {
    return null;
  }
  const header = failedCheck === null ? null : `check ${failedCheck} failed:\n`;
  if (header === null || !failureDetail.startsWith(header)) {
    return { output: failureDetail };
  }
  const output = failureDetail.slice(header.length);
  return output.trim() === "" ? "no_output" : { output };
}
