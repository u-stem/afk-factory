import type { Clock } from "@/server/application/ports/clock";
import type {
  FactoryStatus,
  LoginStatus,
} from "@/server/application/ports/factory-status";

/** ログインしている答えを、読み直さずに使い回す長さ(ミリ秒)。着手の確かめと画面が、claude を動かす回数を抑えるため。 */
export const LOGIN_CACHE_MS = 30 * 1000;

/** ログインの答えを使い回す `FactoryStatus`。実行が終わったときなど、答えを捨てたいときに `forgetLogin` を呼ぶ。 */
export type CachedLoginStatus = FactoryStatus & {
  /** 覚えているログインの答えを捨てる。次に読むときは、claude に聞き直す。 */
  forgetLogin(): void;
};

/**
 * ログインの答えを一定の間だけ使い回す `FactoryStatus` を作る。
 *
 * 着手の確かめ(15秒ごと)と画面の状態の読み出しが、同じ答えを分け合い、`claude auth status` を動かす回数を抑える。
 * 使い回すのは、ログインしていて、期限が過ぎていない答えだけにする。
 * ログインしていない答え、読めなかった答え、期限を過ぎた答えは使い回さない。
 * ログインし直したときに、次の確かめで気づくため。
 * 実行や案作りが終わったときは、`forgetLogin` で答えを捨てる。ログインが切れて終わったときに、次の確かめで気づくため。
 * 読み出しの途中で答えを捨てたときは、その読み出しの答えを覚えない。
 * 読み出しが重なったときは、後に始めた読み出しがすでに終わっていれば、先に始めた読み出しの答えを覚えない。
 *
 * @param status ログインを読む元。
 * @param clock 答えを読んだ時刻と、期限との比べに使う時刻。
 * @returns ログインの答えを使い回す状態。ログイン以外は、元の状態にそのまま任せる。
 */
export function createCachedLoginStatus(
  status: FactoryStatus,
  clock: Clock,
): CachedLoginStatus {
  let cached: {
    readonly answer: LoginStatus;
    readonly readAtMs: number;
  } | null = null;
  // 答えを捨てるたびに進める。読み出しの途中で捨てられたかを見分けるため。
  let generation = 0;
  // 読み出しを始めた順の番号と、終わった読み出しのうち最も後に始めたものの番号。
  // 重なった読み出しで、先に始めた古い答えが、後に始めた新しい答えを上書きしないため。
  let startedCount = 0;
  let settledNumber = 0;
  return {
    async login(timeoutMs) {
      const nowMs = clock.now().getTime();
      if (
        cached !== null &&
        nowMs - cached.readAtMs < LOGIN_CACHE_MS &&
        (cached.answer.expiresAt === null ||
          cached.answer.expiresAt.getTime() > nowMs)
      ) {
        return cached.answer;
      }
      const startedGeneration = generation;
      startedCount += 1;
      const number = startedCount;
      const answer = await status.login(timeoutMs);
      const newest = number > settledNumber;
      if (newest) settledNumber = number;
      if (newest && startedGeneration === generation) {
        cached =
          answer !== undefined && answer.loggedIn
            ? { answer, readAtMs: nowMs }
            : null;
      }
      return answer;
    },
    forgetLogin() {
      generation += 1;
      cached = null;
    },
    loginCommand: () => status.loginCommand(),
    lastRateLimit: () => status.lastRateLimit(),
    recordRateLimit: (info) => {
      status.recordRateLimit(info);
    },
  };
}
