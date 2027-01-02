import type { CodexLogin } from "@/server/application/ports/codex-login";
import type { CodexLoginState } from "@/server/domain/codex-login-state";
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

// 状態と、ログインの有無を読めなかったときの原因。読めたら、原因は null。
function readingOf(result: CommandResult): {
  readonly state: CodexLoginState;
  readonly cause: string | null;
} {
  if (result === "not_started") {
    return { state: "missing", cause: "codex was not found in PATH" };
  }
  if (result === "stopped") {
    return { state: "unread", cause: "codex did not end in time" };
  }
  switch (result.exitCode) {
    case EXIT_LOGGED_IN:
      return { state: "logged_in", cause: null };
    case EXIT_LOGGED_OUT:
      return { state: "logged_out", cause: null };
    default:
      return { state: "unread", cause: `codex ended with ${result.exitCode}` };
  }
}

/**
 * ファクトリー専用のフォルダの codex のログインを確かめる部品を作る。
 *
 * 呼ぶたびに `codex login status` を流す。ログインしていれば 0 で、していなければ 1 で終わる(0.180.0 で確かめた)。
 *
 * @param options `command` は実行する codex のパスか名前。`loginDir` は、ファクトリー専用のログインのフォルダ(`CODEX_HOME`)。
 *   `env`、`emptyGhConfig`、`runsDir` は、起動(`createCodexRunner`)に渡すものと同じ。違う PATH で確かめると、確かめだけが通り、起動で codex が見つからないことがあるため。
 *   `registry` があれば、動いている codex を登録する。
 *   `log` は、ログインの有無を読めなかった原因を書く先。着手の確かめのたびに同じ行を書かないよう、原因が変わったときだけ書く。
 */
export function createCodexLogin(options: {
  readonly command: string;
  readonly loginDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly emptyGhConfig: string;
  readonly runsDir: string;
  readonly registry?: ProcessRegistry | undefined;
  readonly log: (message: string) => void;
}): CodexLogin {
  let written: string | null = null;
  return {
    async check(timeoutMs = STATUS_TIMEOUT_MS) {
      const result = await runCommandResult(
        [options.command, "login", "status"],
        {
          cwd: privateTemp(),
          env: codexEnv({ ...options, mcpToken: null }),
          timeoutMs,
          registry: options.registry,
        },
      );
      const { state, cause } = readingOf(result);
      if (cause !== null && cause !== written) {
        options.log(`Could not read the login of codex: ${cause}`);
      }
      written = cause;
      return state;
    },
    loginCommand: () => `CODEX_HOME=${shellWord(options.loginDir)} codex login`,
  };
}
