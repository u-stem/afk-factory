import { tmpdir } from "node:os";

import type { CommandRunner } from "@/server/application/ports/command-runner";
import type { RunPlace } from "@/server/domain/run-place";
import { lowPriorityArgv } from "@/server/infrastructure/process/low-priority";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  type CommandResult,
  runCommandResult,
} from "@/server/infrastructure/process/spawn-command";
import {
  enterSandbox,
  type SandboxEntry,
} from "@/server/infrastructure/sandbox/sandbox-process";

// 結果に残す出力の長さ(文字数)。エージェントに渡すときと記録に残すときに、長すぎないようにする。
// 失敗の理由は出力の終わりに出ることが多いので、末尾を残す。
const OUTPUT_LIMIT = 8000;

/**
 * `sh -c` でコマンドを流す `CommandRunner` を作る。
 *
 * 出力は、標準出力の後に標準エラーをつなげる。2つの順は混ざらない。
 * Mac で動かすコマンドは、サーバーより低い優先度で流す(`lowPriorityArgv`)。VM の中では、VM に割り当てた CPU の数が抑える。
 *
 * @param options `env` は子に渡す環境変数。流すときに足す分(`run` の `env`)のほかは、これがすべてである。エージェントと同じ環境を渡す。
 *   `registry` があれば、流している間のコマンドを登録し、`stopAll` で止められるようにする。
 *   `sandbox` は、VM の中へ入る口。その `commandEnv` は、VM の中で足す環境変数である。省くと、VM を使えない。
 * @returns コマンドの ports。
 */
export function createShellCommandRunner(options: {
  readonly env: Readonly<Record<string, string>>;
  readonly registry?: ProcessRegistry;
  readonly sandbox?:
    | (SandboxEntry & { readonly commandEnv: Readonly<Record<string, string>> })
    | undefined;
}): CommandRunner {
  type Limits = { readonly timeoutMs: number; readonly signal: AbortSignal };

  function start(
    cwd: string,
    argv: readonly string[],
    env: Readonly<Record<string, string>>,
    limits: Limits,
  ): Promise<CommandResult> {
    const { registry } = options;
    return runCommandResult(argv, { cwd, env, registry, ...limits });
  }

  async function runInSandbox(
    name: string,
    cwd: string,
    argv: readonly string[],
    env: Readonly<Record<string, string>>,
    limits: Limits,
  ): Promise<CommandResult> {
    const { sandbox } = options;
    if (sandbox === undefined) return "not_started";
    const target = { name, cwd, env: { ...sandbox.commandEnv, ...env } };
    const inside = enterSandbox(sandbox, target, argv);
    try {
      const result = await start(tmpdir(), inside.argv, inside.env, limits);
      if (result === "stopped") await inside.stop();
      return result;
    } finally {
      inside.dispose();
    }
  }

  function runAt(
    place: RunPlace,
    cwd: string,
    command: string,
    env: Readonly<Record<string, string>>,
    limits: Limits,
  ): Promise<CommandResult> {
    const argv = ["/bin/sh", "-c", command];
    return place.kind === "sandbox"
      ? runInSandbox(place.name, cwd, argv, env, limits)
      : start(cwd, lowPriorityArgv(argv), { ...options.env, ...env }, limits);
  }

  return {
    async run(cwd, command, timeoutMs, signal, { place, env = {} }) {
      const limits = { timeoutMs, signal };
      const outcome = await runAt(place, cwd, command, env, limits);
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
