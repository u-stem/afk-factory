import type { Clock } from "@/server/application/ports/clock";
import type { SleepWatch } from "@/server/application/ports/sleep-watch";
import type { IntervalTimers } from "@/server/infrastructure/watcher-schedule";

// 時刻を見る間隔。
const LOOK_EVERY_MS = 5 * 1000;
// 前に見てからこれより空いたら、寝たとみなす。重い処理でタイマーが少し遅れただけでは、寝たとしない長さにする。
const SLEPT_AFTER_MS = 30 * 1000;

/**
 * 間隔ごとに時刻を見て、寝たかを決める `SleepWatch` を作る。
 *
 * 寝ている間はタイマーが動かないので、起きた後に見た時刻が、前に見た時刻から大きく空く。
 * 起きた直後は、タイマーより先に、つながらなくなったコマンドの失敗が届くことがあるので、聞かれたときにも時刻を見る。
 *
 * @param options 時計と、間隔のタイマー。
 */
export function createSleepWatch<Handle>(options: {
  readonly clock: Clock;
  readonly timers: IntervalTimers<Handle>;
}): SleepWatch {
  const { clock, timers } = options;
  return {
    start() {
      let lookedAt = clock.now().getTime();
      let slept = false;
      const look = () => {
        const now = clock.now().getTime();
        slept ||= now - lookedAt > SLEPT_AFTER_MS;
        lookedAt = now;
      };
      const timer = timers.set(look, LOOK_EVERY_MS);
      return {
        slept: () => {
          look();
          return slept;
        },
        stop: () => timers.clear(timer),
      };
    },
  };
}
