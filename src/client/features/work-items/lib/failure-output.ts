/** 失敗の詳細の箱に出すもの。`no_output` は、通らなかった検証が何も出力しなかったこと。 */
export type FailureOutput = { readonly output: string } | "no_output";

/**
 * 失敗した実行の詳細のうち、箱に入れて出す出力を決める。
 *
 * 通らなかった検証が分かり、詳細がその検証の見出しの行で始まるときは、見出しの後の出力だけを出す。
 * 見出しの行は、サーバーの `src/server/application/run-work-item-verify.ts`(`findProblems`)が付ける。
 * 名前は「通らなかった検証」として別に出すので、見出しを箱に重ねないため。
 * ほかの問題が先に並ぶなど、見出しで始まらない詳細は、そのまま出す。
 * 保存してある詳細は、サーバーの記録のまま変えない。
 *
 * @param run 実行の、通らなかった検証の名前と、失敗の詳細。
 * @returns 箱に出す出力。検証が空白しか出力しなかったときは `no_output`。詳細がなければ null。
 */
export function failureOutput(run: {
  readonly failedCheck: string | null;
  readonly failureDetail: string | null;
}): FailureOutput | null {
  const { failedCheck, failureDetail } = run;
  if (failureDetail === null) return null;
  const header = failedCheck === null ? null : `check ${failedCheck} failed:\n`;
  if (header === null || !failureDetail.startsWith(header)) {
    return { output: failureDetail };
  }
  const output = failureDetail.slice(header.length);
  return output.trim() === "" ? "no_output" : { output };
}
