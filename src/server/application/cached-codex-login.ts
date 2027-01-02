import { LOGIN_CACHE_MS } from "@/server/application/cached-login-status";
import type { Clock } from "@/server/application/ports/clock";
import type { CodexLogin } from "@/server/application/ports/codex-login";

/**
 * codex のログインの答えを、`LOGIN_CACHE_MS` の間だけ使い回す `CodexLogin` を作る。
 *
 * 着手の確かめ(15秒ごと)と画面の状態の読み出しが、同じ答えを分け合う。
 * 別々に読むと、着手が止まっているのに、画面が「ログインしています」と言うことがあるため。
 * 使い回すのは、ログインしている答えだけにする。ログインし直したときに、次の確かめで気づくため。
 *
 * @param login ログインを読む元。
 * @param clock 答えを読んだ時刻を測る時計。
 * @returns ログインの答えを使い回す `CodexLogin`。
 */
export function createCachedCodexLogin(
  login: CodexLogin,
  clock: Clock,
): CodexLogin {
  // ログインしていると読んだ時刻(ミリ秒)。最後の答えが別の状態なら null。
  let loggedInAtMs: number | null = null;
  return {
    async check() {
      const nowMs = clock.now().getTime();
      if (loggedInAtMs !== null && nowMs - loggedInAtMs < LOGIN_CACHE_MS) {
        return "logged_in";
      }
      const state = await login.check();
      loggedInAtMs = state === "logged_in" ? nowMs : null;
      return state;
    },
    loginCommand: () => login.loginCommand(),
  };
}
