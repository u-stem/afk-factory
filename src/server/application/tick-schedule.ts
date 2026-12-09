import type { Clock } from "@/server/application/ports/clock";

/**
 * 決まった間隔で鳴る見張りの、次に鳴る時刻を、メモリに持つ。
 *
 * タイマー自体は持たない。鳴らす側が、鳴るたびに `tick` を呼ぶ。
 * サーバーを起こし直すと消える。最初に鳴るまでは、次の時刻を知らない。
 */
export type TickSchedule = {
  /** 見張りが鳴ったことを記録し、次に鳴る時刻を、今から間隔だけ先にする。 */
  tick(): void;
  /** 次に鳴る時刻(UTC のミリ秒)。まだ一度も鳴っていなければ null。 */
  nextAtMs(): number | null;
};

/**
 * 次に鳴る時刻の置き場を作る。
 *
 * @param deps 見張りの間隔(ミリ秒)と時刻。間隔は、タイマーに渡す値と同じにする。
 * @returns 鳴ったことを記録する `tick` と、次に鳴る時刻を返す `nextAtMs`。
 */
export function createTickSchedule(deps: {
  readonly intervalMs: number;
  readonly clock: Clock;
}): TickSchedule {
  let nextAtMs: number | null = null;
  return {
    tick() {
      nextAtMs = deps.clock.now().getTime() + deps.intervalMs;
    },
    nextAtMs: () => nextAtMs,
  };
}
