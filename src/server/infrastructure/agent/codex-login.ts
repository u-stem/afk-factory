import type { CodexLogin } from "@/server/application/ports/codex-login";
import { codexEnv } from "@/server/infrastructure/agent/agent-env";
import { privateTemp } from "@/server/infrastructure/private-temp";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { shellWord } from "@/server/infrastructure/process/shell-word";
import { runCommand } from "@/server/infrastructure/process/spawn-command";

// `codex login status` を諦めるまでのミリ秒。手元のファイルを読むだけで、ネットワークを待たない。
const STATUS_TIMEOUT_MS = 10_000;

/**
 * ファクトリー専用のフォルダの codex のログインを確かめる部品を作る。
 *
 * 呼ぶたびに `codex login status` を流す。ログインしていれば 0 で、していなければ 1 で終わる(0.180.0 で確かめた)。
 *
 * @param options `command` は実行する codex のパスか名前。`loginDir` は、ファクトリー専用のログインのフォルダ(`CODEX_HOME`)。
 *   `env`、`emptyGhConfig`、`runsDir` は、起動(`createCodexRunner`)に渡すものと同じ。違う PATH で確かめると、確かめだけが通り、起動で codex が見つからないことがあるため。
 *   `registry` があれば、動いている codex を登録する。
 */
export function createCodexLogin(options: {
  readonly command: string;
  readonly loginDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly emptyGhConfig: string;
  readonly runsDir: string;
  readonly registry?: ProcessRegistry | undefined;
}): CodexLogin {
  return {
    async check() {
      const outcome = await runCommand([options.command, "login", "status"], {
        cwd: privateTemp(),
        env: codexEnv({ ...options, mcpToken: null }),
        timeoutMs: STATUS_TIMEOUT_MS,
        registry: options.registry,
      });
      return outcome?.exitCode === 0;
    },
    loginCommand: () => `CODEX_HOME=${shellWord(options.loginDir)} codex login`,
  };
}
