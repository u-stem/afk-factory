import type { Check } from "./select";

/** 1つの検査を流した結果。 */
export type CheckResult = {
  readonly check: Check;
  readonly exitCode: number;
  /** 標準出力と標準エラーを、出た順に混ぜた文。 */
  readonly output: string;
  readonly durationMs: number;
};

/**
 * 検査が1つ終わるたびに出す行を作る。
 *
 * @param result 終わった検査の結果。
 */
export function statusLine(result: CheckResult): string {
  const mark = result.exitCode === 0 ? "PASS" : "FAIL";
  return `${mark} ${result.check.name} (${(result.durationMs / 1000).toFixed(1)}s)`;
}

/**
 * すべての検査が終わった後に出す文を作る。
 *
 * 通った検査の出力は載せない。落ちた検査が埋もれないようにするため。
 * 落ちた検査の名前は、最後の行にもう一度書く。長い出力の末尾だけを見ても分かるようにするため。
 *
 * @param results すべての検査の結果。落ちた検査の出力は、この順に並ぶ。
 */
export function finalReport(results: readonly CheckResult[]): string {
  const failed = results.filter((result) => result.exitCode !== 0);
  if (failed.length === 0) return `All ${results.length} checks passed.`;
  const sections = failed.map(
    ({ check, exitCode, output }) =>
      `===== ${check.name} failed (exit code ${exitCode}): ${check.run}\n${output.trim() || "(no output)"}\n`,
  );
  const names = failed.map((result) => result.check.name).join(", ");
  return [
    "",
    ...sections,
    `${failed.length} of ${results.length} checks failed: ${names}`,
  ].join("\n");
}
