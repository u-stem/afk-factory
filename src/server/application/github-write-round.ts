import type { Clock } from "@/server/application/ports/clock";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/rate-limit-backoff";

/** 1回の回で GitHub に書く数の上限。残りは、次の回に回す。GitHub の、書き込みの続けて出す数の決まりに、近づけないため。 */
export const MAX_WRITES_PER_ROUND = 10;

/** 1回の回の中で、続けて書く2つの間に置く長さ(ミリ秒)。GitHub は、書き込みを1秒以上空けるよう求めている。 */
export const WRITE_PAUSE_MS = 1000;

/** 回数の上限以外の理由で、GitHub を読めなかった対象を、最初に試し直すまでの長さ(ミリ秒)。続けて読めなければ、倍にする。 */
export const READ_RETRY_BASE_MS = 2 * 60 * 1000;

/** 読めなかった対象を、試し直すまでの長さの上限(ミリ秒)。3日の間に、1分ごとに読み続けないため。 */
export const READ_RETRY_MAX_MS = 60 * 60 * 1000;

/**
 * 1つの対象を進めた後の、続け方。
 *
 * - `go`: 次に進む
 * - `later`: 回数の上限以外の理由で、読めなかったか、例外が出た。この対象は、間を空けて試し直し、ほかの対象に進む
 * - `backoff`: 回数の上限に当たったので、回を終える
 * - `full`: 書く数の上限に達したので、回を終える
 */
export type Next = "go" | "later" | "backoff" | "full";

/**
 * 回数の上限に当たった後の、問い合わせを控える間を持つ。メモリだけに持つ。
 *
 * @param clock 時刻の ports。控える間の終わりは、`start` を呼んだ時刻から数える。
 * @returns `isActive` は、渡した時刻が、控える間の中か。`start` は、今から `RATE_LIMIT_BACKOFF_MS` の間、控える。
 */
export function createBackoff(clock: Clock): {
  isActive(nowMs: number): boolean;
  start(): void;
} {
  let untilMs = 0;
  return {
    isActive: (nowMs) => nowMs < untilMs,
    start: () => {
      untilMs = clock.now().getTime() + RATE_LIMIT_BACKOFF_MS;
    },
  };
}

/**
 * 読めなかった対象を、間を空けて試し直す状態を持つ。メモリだけに持つ。サーバーを起こし直すと、消える。
 *
 * 続けて読めなかった回数に応じて、間は倍に伸び、`READ_RETRY_MAX_MS` で止まる。
 * 対象の型は、ユースケースごとに違うので、キーの型を呼ぶ側が決める。
 *
 * @param clock 時刻の ports。試し直す時刻は、`holdOff` を呼んだ時刻から数える。
 * @returns `holdOff` は、キーの失敗を1つ数えて、次に試す時刻を決める。`release` は、キーを忘れる(読み切れた)。`isHeld` は、渡した時刻が、キーの待ちの中か。
 */
export function createRetryLater<Key>(clock: Clock): {
  holdOff(key: Key): void;
  release(key: Key): void;
  isHeld(key: Key, nowMs: number): boolean;
} {
  const holds = new Map<Key, { failures: number; untilMs: number }>();
  return {
    holdOff: (key) => {
      const failures = (holds.get(key)?.failures ?? 0) + 1;
      const wait = Math.min(
        READ_RETRY_BASE_MS * 2 ** (failures - 1),
        READ_RETRY_MAX_MS,
      );
      holds.set(key, { failures, untilMs: clock.now().getTime() + wait });
    },
    release: (key) => {
      holds.delete(key);
    },
    isHeld: (key, nowMs) => {
      const hold = holds.get(key);
      return hold !== undefined && nowMs < hold.untilMs;
    },
  };
}

/**
 * 書く前に、1回の回の書く数の上限を見て、続けて書く2つの間を空ける。
 *
 * 書く数は数えない。書くと決めた呼び出しが、`round.writes` を足す。
 *
 * @param round 1回の回で、GitHub に書いた数。
 * @param pause 待ちの関数。ミリ秒を渡す。
 * @returns 上限に達していれば `full`(待たない)。書いてよければ undefined。
 */
export async function awaitWriteSlot(
  round: { readonly writes: number },
  pause: (ms: number) => Promise<void>,
): Promise<"full" | undefined> {
  if (round.writes >= MAX_WRITES_PER_ROUND) return "full";
  if (round.writes > 0) await pause(WRITE_PAUSE_MS);
  return undefined;
}
