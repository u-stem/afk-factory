import { tmpdir } from "node:os";

import type { ToolResult } from "@/cli/service/host";

/**
 * 道具を動かして、終わりを待つ。
 *
 * 作業のフォルダは、`cwd` を渡さなければ、一時フォルダにする。呼んだ場所のリポジトリや設定を、道具に読ませないため。
 * 時間内に終わらなければ、SIGKILL で止める。標準エラーは捨てる。
 * 標準入力は閉じる。ログインを問う道具が、答えを待ち続けないため。
 *
 * @param command 実行ファイルの絶対パスと、引数。
 * @param options `env` は、道具に渡す環境変数のすべて。`timeoutMs` は、待つ時間の上限(ミリ秒)。
 *   `cwd` は、作業のフォルダ。
 * @returns 結果。起動できないときと、時間内に終わらないときは undefined。
 */
export async function runTool(
  command: readonly string[],
  options: {
    readonly env: Readonly<Record<string, string>>;
    readonly timeoutMs: number;
    readonly cwd?: string;
  },
): Promise<ToolResult | undefined> {
  try {
    const child = Bun.spawn([...command], {
      cwd: options.cwd ?? tmpdir(),
      env: { ...options.env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: options.timeoutMs,
      killSignal: "SIGKILL",
    });
    const [stdout, code] = await Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]);
    return child.signalCode === null ? { code, stdout } : undefined;
  } catch {
    // 実行ファイルがないときは、起動の時点で投げられる。
    return undefined;
  }
}
