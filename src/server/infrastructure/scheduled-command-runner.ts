import type { ScheduledCommandRunner } from "@/server/application/ports/scheduled-command-runner";
import type { ConfinedPaths } from "@/server/domain/run-place";
import type { ConfinedCommands } from "@/server/infrastructure/confinement/confinement";
import { lowPriorityArgv } from "@/server/infrastructure/process/low-priority";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

/**
 * `sh -c` でコマンドを流す `ScheduledCommandRunner` を作る。
 *
 * 環境は、タスクの実行の `setup` と `checks` と同じに、点検の中だと分かる `AFK_SCHEDULED_CHECK=1` を足したものである。
 * gh のログインを渡すときだけ、利用者のログインを隠す `GH_CONFIG_DIR` を外し、ログインの変数を足す。
 * 囲いの中では、gh の設定のフォルダとキーチェーンに届かないので、代わりに、囲いの外で読んだトークンを渡す。読めなければ、コマンドを流さない。
 *
 * @param options `env` は、gh のログインを隠した、子に渡す環境変数(`agentEnv`)。`ghLogin` は、gh のログインの変数(`ghLoginEnv`)。
 *   `readGhToken` は、gh のトークンを読む関数。`confinement` は、コマンドを囲いの中で動かす形にするもの。
 *   `registry` があれば、流している間のコマンドを登録し、`stopAll` で止められるようにする。
 */
export function createScheduledCommandRunner(options: {
  readonly env: Readonly<Record<string, string>>;
  readonly ghLogin: Readonly<Record<string, string>>;
  readonly readGhToken: () => Promise<string | undefined>;
  readonly confinement: ConfinedCommands;
  readonly registry?: ProcessRegistry;
}): ScheduledCommandRunner {
  const hidden = { ...options.env, AFK_SCHEDULED_CHECK: "1" };
  const { GH_CONFIG_DIR: _emptyConfig, ...open } = options.env;
  const withLogin = { ...open, ...options.ghLogin, AFK_SCHEDULED_CHECK: "1" };
  const { confinement } = options;

  // 囲いの中で流す形にする。渡すと決めた gh のトークンを読めなければ、undefined。
  async function confine(
    paths: ConfinedPaths,
    argv: readonly string[],
    passGhLogin: boolean,
  ) {
    const child = {
      argv: confinement.wrap(paths, argv),
      env: { ...hidden, ...confinement.env },
    };
    if (!passGhLogin) return child;
    const token = await options.readGhToken();
    return token === undefined
      ? undefined
      : { ...child, env: { ...child.env, GH_TOKEN: token } };
  }

  return {
    async run(cwd, command, { timeoutMs, signal, passGhLogin, confined }) {
      const argv = ["/bin/sh", "-c", command];
      const child =
        confined === null
          ? { argv, env: passGhLogin ? withLogin : hidden }
          : await confine(confined, argv, passGhLogin);
      if (child === undefined) return { kind: "not_started" };
      const outcome = await runCommandResult(lowPriorityArgv(child.argv), {
        cwd,
        env: child.env,
        timeoutMs,
        registry: options.registry,
        signal,
      });
      if (outcome === "stopped") return { kind: "timed_out" };
      if (outcome === "not_started") return { kind: "not_started" };
      return { kind: "exited", ...outcome };
    },
  };
}
