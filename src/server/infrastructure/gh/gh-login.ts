import type { GhLogin } from "@/server/application/ports/gh-login";
import type { GhFailure } from "@/server/domain/gh-failure";
import { GH_PINNED_ENV, ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import {
  AUTH_STATUS_ARGS,
  EXIT_AUTH_REQUIRED,
  EXIT_FAILED,
  EXIT_OK,
  ghFailureOfText,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import { privateTemp } from "@/server/infrastructure/private-temp";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  type CommandResult,
  runCommandResult,
} from "@/server/infrastructure/process/spawn-command";

// `gh auth status` が、GitHub の答えを待ちきれなかったときに出す文。gh 2.108.0 の実行ファイルにある文である。
const LOGIN_TIMEOUT_TEXT = "Timeout trying to log in to";

// ログインを確かめられなかった理由。
function unconfirmedReason(
  result: CommandResult,
  envToken: boolean,
): GhFailure {
  if (result === "not_started") return "gh_missing";
  if (result === "stopped") return "gh_timeout";
  if (result.exitCode === EXIT_AUTH_REQUIRED) return "gh_unauthenticated";
  if (result.exitCode !== EXIT_FAILED) return "gh_unexpected";
  // 状態の一覧を、標準出力と標準エラーのどちらに出すかに頼らない。
  const text = `${result.stdout}\n${result.stderr}`;
  if (text.includes(LOGIN_TIMEOUT_TEXT)) return "gh_timeout";
  const failure = ghFailureOfText(text, envToken);
  // 1 で終わるのは、ログインしていないか、トークンが使えないときである。
  return failure === "gh_unexpected" ? "gh_unauthenticated" : failure;
}

/**
 * 利用者の `gh` のログインを、`gh auth status` で確かめる `GhLogin` を作る。
 *
 * 環境は、clone と push と PR の作成に使う gh と同じにする(`ghLoginEnv`)。
 * エージェントに渡す空の `GH_CONFIG_DIR` は使わない。確かめたいのは、ファクトリーが使うログインのため。
 * `gh auth status` は、ログインしていないときとトークンが使えないときに 1 で終わる。
 * 0 以外はすべて、ログインしていないとみなす。動かせなかったときも同じ。
 * 着手の前の確かめなので、確かめられないまま着手するより、着手しない方を選ぶ。
 *
 * @param options `command` は実行する gh のパスか名前。テストは偽の gh を渡す。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを gh に写す。
 *   `timeoutMs` は、`gh auth status` を諦めるまでのミリ秒。
 *   `registry` があれば、動いている gh を登録し、`stopAll` で止められるようにする。
 *   `onUnread` は、ログインしていないとみなした理由を渡す先。答えは、時間切れなどを、ログインの不足と見分けられないためである。省くと渡さない。
 * @returns ログインの状態の ports。
 */
export function createGhLogin(options: {
  readonly command: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly timeoutMs: number;
  readonly registry?: ProcessRegistry;
  readonly onUnread?: ((failure: GhFailure) => void) | undefined;
}): GhLogin {
  return {
    async check() {
      // 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを読ませないため。
      const result = await runCommandResult(
        [options.command, ...AUTH_STATUS_ARGS],
        {
          cwd: privateTemp(),
          env: childEnv(options.env, {
            ...ghLoginEnv(options.env),
            ...GH_PINNED_ENV,
          }),
          timeoutMs: options.timeoutMs,
          registry: options.registry,
        },
      );
      if (typeof result !== "string" && result.exitCode === EXIT_OK) {
        return true;
      }
      options.onUnread?.(unconfirmedReason(result, usesEnvToken(options.env)));
      return false;
    },
  };
}
