import type { CodexLogin } from "@/server/application/ports/codex-login";
import { codexEnv } from "@/server/infrastructure/agent/agent-env";
import { privateTemp } from "@/server/infrastructure/private-temp";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { shellWord } from "@/server/infrastructure/process/shell-word";
import {
  type CommandResult,
  runCommandResult,
} from "@/server/infrastructure/process/spawn-command";

// `codex login status` を諦めるまでのミリ秒。手元のファイルを読むだけで、ネットワークを待たない。
const STATUS_TIMEOUT_MS = 10_000;

const EXIT_LOGGED_IN = 0;
const EXIT_LOGGED_OUT = 1;

// ログインの有無を読めなかった原因。読めたなら null。
function unreadCause(result: CommandResult): string | null {
  if (result === "not_started") return "codex was not found in PATH";
  if (result === "stopped") return "codex did not end in time";
  const { exitCode } = result;
  return exitCode === EXIT_LOGGED_IN || exitCode === EXIT_LOGGED_OUT
    ? null
    : `codex ended with ${exitCode}`;
}

/**
 * ファクトリー専用のフォルダの codex のログインを確かめる部品を作る。
 *
 * 呼ぶたびに `codex login status` を流す。ログインしていれば 0 で、していなければ 1 で終わる(0.180.0 で確かめた)。
 *
 * @param options `command` は実行する codex のパスか名前。`loginDir` は、ファクトリー専用のログインのフォルダ(`CODEX_HOME`)。
 *   `env`、`emptyGhConfig`、`runsDir` は、起動(`createCodexRunner`)に渡すものと同じ。違う PATH で確かめると、確かめだけが通り、起動で codex が見つからないことがあるため。
 *   `registry` があれば、動いている codex を登録する。
 *   `log` は、ログインの有無を読めなかった原因を書く先。答えは、ログインの不足と見分けられないためである。着手の確かめのたびに同じ行を書かないよう、原因が変わったときだけ書く。
 */
export function createCodexLogin(options: {
  readonly command: string;
  readonly loginDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly emptyGhConfig: string;
  readonly runsDir: string;
  readonly registry?: ProcessRegistry | undefined;
  readonly timeoutMs?: number;
  readonly log: (message: string) => void;
}): CodexLogin {
  let written: string | null = null;
  return {
    async check() {
      const result = await runCommandResult(
        [options.command, "login", "status"],
        {
          cwd: privateTemp(),
          env: codexEnv({ ...options, mcpToken: null }),
          timeoutMs: options.timeoutMs ?? STATUS_TIMEOUT_MS,
          registry: options.registry,
        },
      );
      const cause = unreadCause(result);
      if (cause !== null && cause !== written) {
        options.log(`Could not read the login of codex: ${cause}`);
      }
      written = cause;
      return typeof result !== "string" && result.exitCode === EXIT_LOGGED_IN;
    },
    loginCommand: () => `CODEX_HOME=${shellWord(options.loginDir)} codex login`,
  };
}
