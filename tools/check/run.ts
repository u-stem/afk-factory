import type { CheckResult } from "./report";
import type { Check } from "./select";

async function runCheck(check: Check, cwd: string): Promise<CheckResult> {
  const startedAt = performance.now();
  // ファクトリーと同じく /bin/sh で流す。標準エラーは、シェルの中で標準出力に混ぜて、出た順を保つ。
  const child = Bun.spawn(["/bin/sh", "-c", `exec 2>&1\n${check.run}`], {
    cwd,
    // 書かないと、起動したときの環境変数が渡る。鍵を持つ印(`enterHeavyRun`)が届かず、順番を待つ検査が終わらなくなる。
    env: process.env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "inherit",
  });
  const output = await new Response(child.stdout).text();
  const exitCode = await child.exited;
  return {
    check,
    exitCode,
    output,
    durationMs: performance.now() - startedAt,
  };
}

/**
 * 検査を同時に流し、どれが落ちても、すべての終わりを待つ。
 *
 * 同時に流してよいのは、どの検査もファイルを書き換えないためである。
 *
 * @param checks 流す検査。
 * @param cwd コマンドを流すフォルダ。
 * @param onFinish 検査が1つ終わるたびに、終わった順に呼ぶ。
 * @returns 結果。終わった順ではなく、`checks` の順に並ぶ。
 */
export function runChecks(
  checks: readonly Check[],
  cwd: string,
  onFinish: (result: CheckResult) => void,
): Promise<CheckResult[]> {
  return Promise.all(
    checks.map(async (check) => {
      const result = await runCheck(check, cwd);
      onFinish(result);
      return result;
    }),
  );
}
