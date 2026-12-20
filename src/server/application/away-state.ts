import type {
  AwayReader,
  AwaySummary,
  AwayView,
} from "@/server/application/away-summary";
import type { AwayPeriodRepository } from "@/server/application/ports/away-period-repository";

/** 最後に終えた離席の要約。終えた離席がなければ null。 */
export type GetLastAway = () => AwaySummary | null;

/** 離席の今の状態。ファクトリーの状態(`GetFactory`)が読む。 */
export type AwayState = {
  /** 続いている離席の様子。離席中でなければ null。 */
  current(): AwayView | null;
  /** 終えた離席があるか。開き直せる要約があるか。 */
  hasLast(): boolean;
  /** 最後に終えた離席の要約を返す。終えた離席がなければ null。 */
  last: GetLastAway;
};

/**
 * 離席の状態を読む操作を作る。
 *
 * @param deps `periods` は離席の記録。`reader` は、幕の件数と要約を、同じ計算で決める。
 * @returns 続いている離席、終えた離席の有無、最後に終えた離席の要約を読む操作。
 */
export function createAwayState(deps: {
  readonly periods: Pick<AwayPeriodRepository, "findOpen" | "findLastEnded">;
  readonly reader: Pick<AwayReader, "view" | "summary">;
}): AwayState {
  return {
    current() {
      const open = deps.periods.findOpen();
      return open === undefined ? null : deps.reader.view(open);
    },
    hasLast: () => deps.periods.findLastEnded() !== undefined,
    last() {
      const period = deps.periods.findLastEnded();
      return period === undefined || period.end === null
        ? null
        : deps.reader.summary(period, period.end);
    },
  };
}
