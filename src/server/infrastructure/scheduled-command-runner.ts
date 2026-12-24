import type { ScheduledCommandRunner } from "@/server/application/ports/scheduled-command-runner";
import { lowPriorityArgv } from "@/server/infrastructure/process/low-priority";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

/**
 * `sh -c` でコマンドを流す `ScheduledCommandRunner` を作る。
 *
 * 環境は、作業項目の実行の `setup` と `checks` と同じに、定期の確認の中だと分かる `AFK_SCHEDULED_CHECK=1` を足したものである。
 * gh のログインを渡すときだけ、利用者のログインを隠す `GH_CONFIG_DIR` を外し、ログインの変数を足す。
 *
 * @param options `env` は、gh のログインを隠した、子に渡す環境変数(`agentEnv`)。`ghLogin` は、gh のログインの変数(`ghLoginEnv`)。
 *   `registry` があれば、流している間のコマンドを登録し、`stopAll` で止められるようにする。
 */
export function createScheduledCommandRunner(options: {
  readonly env: Readonly<Record<string, string>>;
  readonly ghLogin: Readonly<Record<string, string>>;
  readonly registry?: ProcessRegistry;
}): ScheduledCommandRunner {
  const hidden = { ...options.env, AFK_SCHEDULED_CHECK: "1" };
  const { GH_CONFIG_DIR: _emptyConfig, ...open } = options.env;
  const withLogin = { ...open, ...options.ghLogin, AFK_SCHEDULED_CHECK: "1" };
  return {
    async run(cwd, command, { timeoutMs, signal, passGhLogin }) {
      const outcome = await runCommandResult(
        lowPriorityArgv(["/bin/sh", "-c", command]),
        {
          cwd,
          env: passGhLogin ? withLogin : hidden,
          timeoutMs,
          registry: options.registry,
          signal,
        },
      );
      if (outcome === "stopped") return { kind: "timed_out" };
      if (outcome === "not_started") return { kind: "not_started" };
      return { kind: "exited", ...outcome };
    },
  };
}
