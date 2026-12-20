import type {
  AwayReader,
  AwaySummary,
} from "@/server/application/away-summary";
import type { AwayPeriodRepository } from "@/server/application/ports/away-period-repository";
import type { Clock } from "@/server/application/ports/clock";

/**
 * 離席を終えた結果。
 *
 * `not_found` は、その ID の離席がないか、終えていない離席が別にあること。
 */
export type ReturnFromAwayResult =
  | { readonly ok: true; readonly summary: AwaySummary }
  | { readonly ok: false; readonly reason: "not_found" };

/** 離席を終えて、要約を返す。終えた離席の ID なら、何も変えずに、その要約を返す。 */
export type ReturnFromAway = (id: string) => ReturnFromAwayResult;

/**
 * 離席を終えるユースケースを作る。
 *
 * 続いている離席と ID が合うときだけ、終える。離席が入れた自動進行は、切に戻す。
 * 人が離席の間に自動進行を切ったか、切って入れ直したときは、触らない。
 * 終えた離席の ID(同じ終了の2回目、古い画面の終了)は、何も変えずに、その要約を返す。
 * 書いた後に、自動進行を切に戻したときは、設定を保存したと知らせる。
 *
 * @param deps `onSaved` は、設定を保存したときに呼ぶ。
 * @returns 離席を終える関数。
 */
export function createReturnFromAway(deps: {
  readonly periods: Pick<AwayPeriodRepository, "findOpen" | "findById" | "end">;
  readonly reader: Pick<AwayReader, "closing" | "summary">;
  readonly clock: Clock;
  readonly onSaved: () => void;
}): ReturnFromAway {
  // 終えた離席の要約。続いている離席と終えていない行は、返さない。
  function summaryOfEnded(id: string): ReturnFromAwayResult {
    const period = deps.periods.findById(id);
    if (period === undefined || period.end === null) {
      return { ok: false, reason: "not_found" };
    }
    return { ok: true, summary: deps.reader.summary(period, period.end) };
  }

  return (id) => {
    const open = deps.periods.findOpen();
    if (open === undefined || open.id !== id) return summaryOfEnded(id);
    const ended = deps.periods.end({
      id,
      ...deps.reader.closing(open, deps.clock.now()),
    });
    if (ended === undefined || ended.period.end === null) {
      return summaryOfEnded(id);
    }
    if (ended.turnedOffAutoRun) deps.onSaved();
    return {
      ok: true,
      summary: deps.reader.summary(ended.period, ended.period.end),
    };
  };
}
