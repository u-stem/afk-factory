import type { CommandRunner } from "@/server/application/ports/command-runner";
import type { RunPlace } from "@/server/domain/run-place";
import type { ConfinedCommands } from "@/server/infrastructure/confinement/confinement";
import { privateTemp } from "@/server/infrastructure/private-temp";
import { lowPriorityArgv } from "@/server/infrastructure/process/low-priority";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  COMMAND_OUTPUT_SIDE_BYTES,
  type CommandResult,
  runCommandResult,
} from "@/server/infrastructure/process/spawn-command";
import {
  enterSandbox,
  type SandboxEntry,
  type SandboxProblem,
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
 *   `confinement` は、コマンドを囲いの中で動かす形にするもの。
 *   `sandbox` は、VM の中へ入る口。その `commandEnv` は、VM の中で足す環境変数である。省くと、VM を使えない。
 * @returns コマンドの ports。
 */
export function createShellCommandRunner(options: {
  readonly env: Readonly<Record<string, string>>;
  readonly registry?: ProcessRegistry;
  readonly confinement: ConfinedCommands;
  readonly sandbox?:
    | (SandboxEntry & { readonly commandEnv: Readonly<Record<string, string>> })
    | undefined;
}): CommandRunner {
  type Limits = { readonly timeoutMs: number; readonly signal: AbortSignal };

  function start(
    cwd: string,
    argv: readonly string[],
    env: Readonly<Record<string, string>>,
    limits: Limits & { readonly stdin?: string },
  ): Promise<CommandResult> {
    const { registry } = options;
    const keptSideBytes = COMMAND_OUTPUT_SIDE_BYTES;
    return runCommandResult(argv, {
      cwd,
      env,
      registry,
      keptSideBytes,
      ...limits,
    });
  }

  async function runInSandbox(
    name: string,
    cwd: string,
    argv: readonly string[],
    env: Readonly<Record<string, string>>,
    limits: Limits,
  ): Promise<CommandResult | SandboxProblem> {
    const { sandbox, registry } = options;
    const target = { name, cwd, env: { ...sandbox?.commandEnv, ...env } };
    const inside = enterSandbox(sandbox, target, argv);
    if ("problem" in inside) return inside;
    // サーバーが終わるときは、下の待ちの先へ進めない。中を止めるコマンドだけは、`stopAll` の中で起動しておく。
    const untrack = registry?.trackWait(() => void inside.close());
    try {
      const { stdin } = inside;
      const result = await start(privateTemp(), inside.argv, inside.env, {
        ...limits,
        stdin,
      });
      const ended = await inside.close();
      if (typeof result === "string" || result.exitCode === 0 || ended) {
        return result;
      }
      // 長い出力は末尾だけを残すので、理由を後ろに置く。
      const output = `${result.stdout}${result.stderr}`.trimEnd();
      return {
        problem: `${output}\nthe sandbox could not finish the command`,
      };
    } finally {
      await inside.close();
      untrack?.();
    }
  }

  function runAt(
    place: RunPlace,
    cwd: string,
    command: string,
    env: Readonly<Record<string, string>>,
    limits: Limits,
  ): Promise<CommandResult | SandboxProblem> {
    const argv = ["/bin/sh", "-c", command];
    if (place.kind === "sandbox") {
      return runInSandbox(place.name, cwd, argv, env, limits);
    }
    if (place.kind === "mac") {
      const all = { ...options.env, ...env };
      return start(cwd, lowPriorityArgv(argv), all, limits);
    }
    const { confinement } = options;
    return start(
      cwd,
      lowPriorityArgv(confinement.wrap(place.paths, argv)),
      { ...options.env, ...confinement.env(place.paths), ...env },
      limits,
    );
  }

  return {
    async run(cwd, command, timeoutMs, signal, { place, env = {} }) {
      const limits = { timeoutMs, signal };
      const outcome = await runAt(place, cwd, command, env, limits);
      if (outcome === "not_started") {
        const failed = { ok: false, output: "command could not start" };
        // VM へ入る口は、いつも `sbx` である。起動できないのは、流すコマンドのせいではない。
        return place.kind === "sandbox"
          ? { ...failed, sandboxFailed: true }
          : failed;
      }
      if (outcome === "stopped") {
        if (signal.aborted) return { ok: false, output: "command was stopped" };
        return {
          ok: false,
          output: `command did not finish within ${timeoutMs} ms`,
          timedOut: true,
        };
      }
      if ("problem" in outcome) {
        const output = outcome.problem.slice(-OUTPUT_LIMIT);
        return { ok: false, output, sandboxFailed: true };
      }
      return {
        ok: outcome.exitCode === 0,
        output: `${outcome.stdout}${outcome.stderr}`.slice(-OUTPUT_LIMIT),
      };
    },
  };
}
