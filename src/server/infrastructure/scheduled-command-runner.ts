import type {
  ScheduledCommandResult,
  ScheduledCommandRunner,
} from "@/server/application/ports/scheduled-command-runner";
import type { ConfinedCommands } from "@/server/infrastructure/confinement/confinement";
import type { GhLoginLender } from "@/server/infrastructure/gh/gh-login-lender";
import { lowPriorityArgv } from "@/server/infrastructure/process/low-priority";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  COMMAND_OUTPUT_SIDE_BYTES,
  runCommandResult,
} from "@/server/infrastructure/process/spawn-command";

/**
 * `sh -c` でコマンドを流す `ScheduledCommandRunner` を作る。
 *
 * 環境は、タスクの実行の `setup` と `checks` と同じに、点検の中だと分かる `AFK_SCHEDULED_CHECK=1` を足したものである。
 * gh のログインを渡すときだけ、利用者のログインを隠す `GH_CONFIG_DIR` を外し、ログインの変数を足す。
 * 囲いの中では、gh の設定のフォルダとキーチェーンに届かないので、代わりに、借りたログインのフォルダを、そのコマンドの囲いにだけ読ませる。
 *
 * @param options `env` は、gh のログインを隠した、子に渡す環境変数(`agentEnv`)。`ghLogin` は、gh のログインの変数(`ghLoginEnv`)。
 *   `lendGhLogin` は、囲いの中のコマンドに、gh のログインを貸すもの。`confinement` は、コマンドを囲いの中で動かす形にするもの。
 *   `registry` があれば、流している間のコマンドを登録し、`stopAll` で止められるようにする。
 */
export function createScheduledCommandRunner(options: {
  readonly env: Readonly<Record<string, string>>;
  readonly ghLogin: Readonly<Record<string, string>>;
  readonly lendGhLogin: GhLoginLender;
  readonly confinement: ConfinedCommands;
  readonly registry?: ProcessRegistry;
}): ScheduledCommandRunner {
  const hidden = { ...options.env, AFK_SCHEDULED_CHECK: "1" };
  const { GH_CONFIG_DIR: _emptyConfig, ...open } = options.env;
  const withLogin = { ...open, ...options.ghLogin, AFK_SCHEDULED_CHECK: "1" };
  const { confinement } = options;

  return {
    async run(cwd, command, { timeoutMs, signal, passGhLogin, confined }) {
      const argv = ["/bin/sh", "-c", command];
      const start = async (
        child: readonly string[],
        env: Readonly<Record<string, string>>,
      ): Promise<ScheduledCommandResult> => {
        const outcome = await runCommandResult(lowPriorityArgv(child), {
          cwd,
          env,
          timeoutMs,
          keptSideBytes: COMMAND_OUTPUT_SIDE_BYTES,
          registry: options.registry,
          signal,
        });
        if (outcome === "stopped") return { kind: "timed_out" };
        if (outcome === "not_started") return { kind: "not_started" };
        return { kind: "exited", ...outcome };
      };
      if (confined === null) {
        return start(argv, passGhLogin ? withLogin : hidden);
      }
      const env = { ...hidden, ...confinement.env(confined) };
      if (!passGhLogin) return start(confinement.wrap(confined, argv), env);
      return options.lendGhLogin(async (configDir) => {
        if (configDir === undefined) return { kind: "no_gh_login" };
        const runFolders = [...confined.runFolders, configDir];
        return start(confinement.wrap({ ...confined, runFolders }, argv), {
          ...env,
          GH_CONFIG_DIR: configDir,
        });
      });
    },
  };
}
