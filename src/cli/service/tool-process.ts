import type { ToolResult } from "@/cli/service/host";
import { killGroup } from "@/cli/service/kill-group";

/**
 * 道具を動かして、終わりを待つ。
 *
 * 作業のフォルダは、`cwd` を渡さなければ、`/` にする。呼んだ場所のリポジトリや設定を、道具に読ませないため。
 * 一時フォルダにはしない。囲いの中のコマンドも書けるので、そこに置かれた設定を、道具が読むため。
 * 時間内に終わらなければ、SIGKILL で止める。標準エラーは、`captureStderr` がなければ捨てる。
 * 標準入力は閉じる。ログインを問う道具が、答えを待ち続けないため。
 *
 * @param command 実行ファイルの絶対パスと、引数。
 * @param options `env` は、道具に渡す環境変数のすべて。`timeoutMs` は、待つ時間の上限(ミリ秒)。
 *   `cwd` は、作業のフォルダ。
 *   `killGroup` は、道具を新しいセッション(プロセスグループ)で動かし、時間切れでは、そのグループ全体を止める。
 *   孫のプロセスが、道具が止まった後も、標準出力や作業のフォルダを使い続けないためである。
 *   `captureStderr` は、標準エラーも読んで、`stderr` に入れる。道具が出す文で、失敗の種類を見分けるときだけ使う。
 * @returns 結果。起動できないときと、時間内に終わらないときは undefined。
 */
export async function runTool(
  command: readonly string[],
  options: {
    readonly env: Readonly<Record<string, string>>;
    readonly timeoutMs: number;
    readonly cwd?: string;
    readonly killGroup?: boolean;
    readonly captureStderr?: boolean;
  },
): Promise<ToolResult | undefined> {
  const group = options.killGroup === true;
  const capture = options.captureStderr === true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const child = Bun.spawn([...command], {
      cwd: options.cwd ?? "/",
      env: { ...options.env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: capture ? "pipe" : "ignore",
      killSignal: "SIGKILL",
      // グループで動かすときは、Bun の時間切れ(直の子だけを止める)を使わず、自分で、グループごと止める。
      ...(group ? { detached: true } : { timeout: options.timeoutMs }),
    });
    if (group) {
      timer = setTimeout(() => killGroup(child), options.timeoutMs);
    }
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      capture ? new Response(child.stderr).text() : Promise.resolve(undefined),
      child.exited,
    ]);
    if (child.signalCode !== null) return undefined;
    return stderr === undefined ? { code, stdout } : { code, stdout, stderr };
  } catch {
    // 実行ファイルがないときは、起動の時点で投げられる。
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
