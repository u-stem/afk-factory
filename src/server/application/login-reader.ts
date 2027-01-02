import { LOGIN_CACHE_MS } from "@/server/application/cached-login-status";
import type { FailureNotes } from "@/server/application/failure-notes";
import type { Clock } from "@/server/application/ports/clock";
import type { LoginStatus } from "@/server/application/ports/factory-status";

// まだ一度もログインを読めていないときの答え。
const UNREAD_LOGIN: LoginStatus = { loggedIn: false, expiresAt: null };

/**
 * 画面の読み直しのために、ログインの答えを使い回して読む関数を作る。
 *
 * 最後に読んでから `LOGIN_CACHE_MS` の間は、読み直さない。過ぎたら読み直すが、読み終えるのを待たずに、前の答えを返す。
 * 画面の読み直しのたびに、CLI の答えを待たせないため。待つのは、まだ一度も読めていないときと、`waitsForLogin` のときだけである。
 * 重なった呼び出しは、1回の読み出しを分け合う。
 * 読めなかったとき(読み出しが undefined を返すか、投げたとき)は、前の答えを残す。一度も読めていなければ、ログインしていないと答える。
 *
 * @param input `name` は、失敗の行に書く CLI の名前。`read` は読み出し、`failures` は投げたことの記録。
 *   `waitsForLogin` が真なら、ログインしていない間は、読み直しを待つ。ログインした後の、初めの画面の読み直しで、ログインしたことを見せるためである。すぐに答える CLI にだけ使う。
 */
export function createLoginReader(input: {
  readonly name: string;
  readonly read: () => Promise<LoginStatus | undefined>;
  readonly clock: Clock;
  readonly failures: Pick<FailureNotes, "failed" | "succeeded">;
  readonly waitsForLogin?: boolean;
}): () => Promise<LoginStatus> {
  const key = `login ${input.name}`;
  const nowMs = () => input.clock.now().getTime();
  let known: LoginStatus | null = null;
  // 最後に読み終えた時刻(ミリ秒)。読めなかったときも記録する。まだ読み終えていなければ null。
  let readAt: number | null = null;
  let reading: Promise<void> | null = null;

  // 読み出しが投げても、前の答えを残し、次の読み出しができるようにする。投げた答えは、読めなかった答えと同じに扱う。
  // 投げたまま返すと、待たずに読み直した呼び出しで、誰も受けない拒否になるため。
  function readAgain(): Promise<void> {
    reading ??= input
      .read()
      .then(
        (answer) => {
          input.failures.succeeded(key);
          if (answer !== undefined) known = answer;
        },
        (error: unknown) => {
          input.failures.failed(
            key,
            `Failed to read the ${input.name} login`,
            error,
          );
        },
      )
      .finally(() => {
        readAt = nowMs();
        reading = null;
      });
    return reading;
  }

  return async () => {
    const stale = readAt === null || nowMs() - readAt >= LOGIN_CACHE_MS;
    const pending = stale ? readAgain() : undefined;
    if (known === null || (input.waitsForLogin === true && !known.loggedIn)) {
      await pending;
    }
    return known ?? UNREAD_LOGIN;
  };
}
