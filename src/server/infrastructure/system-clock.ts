import type { Clock } from "@/server/application/ports/clock";

/** 実際の時刻を返す `Clock`。 */
export const systemClock: Clock = {
  now: () => new Date(),
};
