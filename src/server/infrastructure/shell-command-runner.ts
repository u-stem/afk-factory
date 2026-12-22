import type { CommandRunner } from "@/server/application/ports/command-runner";
import { lowPriorityArgv } from "@/server/infrastructure/process/low-priority";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// 結果に残す出力の長さ(文字数)。エージェントに渡すときと記録に残すときに、長すぎないようにする。
// 失敗の理由は出力の終わりに出ることが多いので、末尾を残す。
const OUTPUT_LIMIT = 8000;

/**
 * `sh -c` でコマンドを流す `CommandRunner` を作る。
 *
 * 出力は、標準出力の後に標準エラーをつなげる。2つの順は混ざらない。
 * コマンドは、サーバーより低い優先度で流す(`lowPriorityArgv`)。
 *
 * @param options `env` は子に渡す環境変数。流すときに足す分(`run` の `env`)のほかは、これがすべてである。エージェントと同じ環境を渡す。
 *   `registry` があれば、流している間のコマンドを登録し、`stopAll` で止められるようにする。
 * @returns コマンドの ports。
 */
export function createShellCommandRunner(options: {
  readonly env: Readonly<Record<string, string>>;
  readonly registry?: ProcessRegistry;
}): CommandRunner {
  return {
    async run(cwd, command, timeoutMs, signal, env = {}) {
      const outcome = await runCommandResult(
        lowPriorityArgv(["/bin/sh", "-c", command]),
        {
          cwd,
          env: { ...options.env, ...env },
          timeoutMs,
          registry: options.registry,
          signal,
        },
      );
      if (typeof outcome === "string") {
        if (signal.aborted) return { ok: false, output: "command was stopped" };
        return {
          ok: false,
          output: `command did not finish within ${timeoutMs} ms`,
          // 起動できなかったときは、時間切れではない。
          ...(outcome === "stopped" ? { timedOut: true } : {}),
        };
      }
      return {
        ok: outcome.exitCode === 0,
        output: `${outcome.stdout}${outcome.stderr}`.slice(-OUTPUT_LIMIT),
      };
    },
  };
}
