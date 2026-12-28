import type { Clock } from "@/server/application/ports/clock";
import { SCREEN_WATCHED_MS } from "@/server/domain/phone-push";

/** Mac の画面を、人が見ているかの覚え。 */
type ScreenPresence = {
  /** Mac の画面で、人が何かをした。見えている画面が、入力のたびに間を空けて知らせる。 */
  used(): void;
  /** 今、見ているか。 */
  watched(): boolean;
};

/**
 * Mac の画面を、人が見ているかを覚える。覚えるのはメモリだけである。
 *
 * 離席中は、直前まで触っていても、見ていないとする。
 *
 * @param deps 時計と、離席中かを読む関数。
 * @returns 使ったことを覚える口と、見ているかを答える口。
 */
export function createScreenPresence({
  clock,
  away,
}: {
  readonly clock: Clock;
  readonly away: () => boolean;
}): ScreenPresence {
  let lastUsed: number | null = null;
  return {
    used() {
      lastUsed = clock.now().getTime();
    },
    watched: () =>
      lastUsed !== null &&
      clock.now().getTime() - lastUsed < SCREEN_WATCHED_MS &&
      !away(),
  };
}
