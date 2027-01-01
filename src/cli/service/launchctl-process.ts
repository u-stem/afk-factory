import { failure } from "@/cli/errors";
import { excerpt, stripControl } from "@/cli/lib/text";
import type { LaunchctlRun } from "@/cli/service/launchd";
import { COMMAND_NAME } from "@/shared/app-name";

/** macOS の `launchctl`。名前ではなく、絶対パスで動かす。PATH 上の同名の実行ファイルを、動かさないため。 */
const LAUNCHCTL = "/bin/launchctl";

/**
 * 本物の `launchctl` を動かす関数を作る。
 *
 * 時間内に終わらなければ、SIGKILL で止めて、失敗にする。
 * 環境変数は、PATH だけを渡す。呼んだシェルの変数を、混ぜないため。
 * 新しいセッションで動かす。端末の Ctrl-C は、CLI と同じグループの子にも届き、外すのを待つ途中で死なせてしまうため。
 *
 * @param options `path` は実行ファイルの絶対パス。テストが、偽の実行ファイルに替える。
 */
export function createLaunchctlRunner(
  options: { readonly path?: string } = {},
): LaunchctlRun {
  const path = options.path ?? LAUNCHCTL;
  return async (args, timeoutMs) => {
    let child: Bun.Subprocess<"ignore", "pipe", "pipe">;
    try {
      child = Bun.spawn([path, ...args], {
        env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        timeout: timeoutMs,
        killSignal: "SIGKILL",
        detached: true,
      });
    } catch (error) {
      throw failure(
        `launchctl を起動できませんでした: ${excerpt(stripControl(String(error)), 200)}`,
      );
    }
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    if (child.signalCode !== null) {
      throw failure(
        `launchctl が時間内に終わりませんでした（${Math.round(timeoutMs / 1000)}秒）。`,
        `もう一度試してください。続くときは、${COMMAND_NAME} service status で状態を確認してください。`,
      );
    }
    return { code, stdout, stderr };
  };
}
