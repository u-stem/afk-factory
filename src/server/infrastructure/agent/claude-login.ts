import { tmpdir } from "node:os";

import { z } from "zod";

import type { Clock } from "@/server/application/ports/clock";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import { mergeUsageWindows } from "@/server/domain/usage-window";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommand } from "@/server/infrastructure/process/spawn-command";

// `claude auth status` を諦めるまでの既定のミリ秒。手元の設定を読むだけで、ネットワークを待たない。
const STATUS_TIMEOUT_MS = 10_000;

// `claude auth status --json` の出力のうち、読むもの。
// 期限は、形が違えば行ごと捨てず、分からないものとして扱う。
const authStatusSchema = z.object({
  loggedIn: z.boolean(),
  loginExpiresAt: z.iso.datetime({ offset: true }).nullable().catch(null),
});

const LOGGED_OUT = { loggedIn: false, expiresAt: null };

function parseAuthStatus(stdout: string) {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    return LOGGED_OUT;
  }
  const parsed = authStatusSchema.safeParse(json);
  if (!parsed.success) return LOGGED_OUT;
  const expiresAt = parsed.data.loginExpiresAt;
  return {
    loggedIn: parsed.data.loggedIn,
    expiresAt: expiresAt === null ? null : new Date(expiresAt),
  };
}

// 引用符なしでシェルに貼っても、そのまま1語として読まれる文字。
const SHELL_SAFE = /^[A-Za-z0-9_\-./:@%+=,]+$/;

// シェルの1語にする。安全な文字だけなら、そのまま返す。そうでなければ単一引用符で囲み、`'` は `'\''` にする。
function shellWord(text: string): string {
  return SHELL_SAFE.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
}

/**
 * ファクトリー専用のログインのフォルダを指して、claude にログインするコマンドの1行を作る。
 *
 * @param loginDir ファクトリー専用のログインのフォルダ(`CLAUDE_CONFIG_DIR`)。空白やシェルの特殊な文字があれば、単一引用符で囲む。
 * @returns `CLAUDE_CONFIG_DIR=<フォルダ> claude auth login`。
 */
export function loginCommandLine(loginDir: string): string {
  return `CLAUDE_CONFIG_DIR=${shellWord(loginDir)} claude auth login`;
}

/**
 * ファクトリー専用のフォルダの claude のログインと、最後に知らされた利用の上限を持つ `FactoryStatus` を作る。
 *
 * ログインの状態は、呼ぶたびに `claude auth status --json` を流して読む。諦めるまでの長さは、呼ぶ側が決められる。
 * 起動できないか、時間内に終わらなければ、読めなかった(`undefined`)と答える。前の答えを残すかは、呼ぶ側が決めるため。
 * 未ログインのときは JSON を出して 1 で終わるので、終わりのコードは見ない。
 * 利用の上限の状態は、メモリにだけ持つ。サーバーを起動し直すと消える。
 * 記録するたびに、状態と解除の時刻は新しいものに替え、枠は名前ごとに重ねる(`mergeUsageWindows`)。
 * 受け取った時刻が古い知らせは、状態と解除の時刻を替えず、枠だけを重ねる。
 *
 * @param options `command` は実行する claude のパスか名前。
 *   `loginDir` は、ファクトリー専用のログインのフォルダ(`CLAUDE_CONFIG_DIR`)。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを子に写す。
 *   `clock` は、利用の上限の状態を記録した時刻と、枠を重ねるときの今の時刻を決める。
 *   `registry` があれば、動いている claude を登録する。止めるときにまとめて止められ、更新の前の確かめ(`inFlight`)が数える。
 * @returns 状態の ports。
 */
export function createClaudeLogin(options: {
  readonly command: string;
  readonly loginDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly clock: Clock;
  readonly registry?: ProcessRegistry | undefined;
}): FactoryStatus {
  let rateLimit: ReturnType<FactoryStatus["lastRateLimit"]> = null;
  return {
    async login(timeoutMs = STATUS_TIMEOUT_MS) {
      // 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダの設定を読ませないため。
      const outcome = await runCommand(
        [options.command, "auth", "status", "--json"],
        {
          cwd: tmpdir(),
          env: childEnv(options.env, { CLAUDE_CONFIG_DIR: options.loginDir }),
          timeoutMs,
          registry: options.registry,
        },
      );
      return outcome === undefined
        ? undefined
        : parseAuthStatus(outcome.stdout);
    },
    loginCommand() {
      return loginCommandLine(options.loginDir);
    },
    lastRateLimit() {
      return rateLimit;
    },
    recordRateLimit(info) {
      const now = options.clock.now();
      const recorded = rateLimit;
      // 受け取った時刻が、記録より古い知らせは、状態と解除の時刻を替えない。
      // その知らせだけが載せた枠は、記録の枠に重ねる。同じ名前の枠は、記録のものを残す。
      // 時計が、記録した時刻より前に戻っていれば、受け取った時刻を比べられないので、比べずに新しい知らせとして記録する。
      if (
        recorded !== null &&
        now.getTime() >= recorded.recordedAt.getTime() &&
        info.observedAt.getTime() < recorded.info.observedAt.getTime()
      ) {
        rateLimit = {
          ...recorded,
          info: {
            ...recorded.info,
            windows: mergeUsageWindows(
              info.windows,
              recorded.info.windows,
              now,
            ),
          },
        };
        return;
      }
      rateLimit = {
        info: {
          ...info,
          windows: mergeUsageWindows(
            recorded?.info.windows ?? [],
            info.windows,
            now,
          ),
        },
        recordedAt: now,
      };
    },
  };
}
