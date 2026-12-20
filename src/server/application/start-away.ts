import type { AwayReader, AwayView } from "@/server/application/away-summary";
import type { AwayPeriodRepository } from "@/server/application/ports/away-period-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { ServerVersion } from "@/server/application/ports/server-version";

/** 離席を始める。続いている離席があれば、何も変えずに、その様子を返す。 */
export type StartAway = () => AwayView;

/**
 * 離席を始めるユースケースを作る。
 *
 * 切れている自動進行は、離席の記録と同じトランザクションで入れる。どちらかが失敗すれば、両方とも書かれない。
 * 続いている離席があれば、何も変えない。2つのタブから同時に押しても、最初の時刻が残る。
 * 書いた後に、設定の保存と同じ仕組みを動かす。自動進行を入れたときは、着手を確かめるよう知らせる。
 *
 * @param deps `onSaved` は、設定を保存したときに呼ぶ。`onMayStart` は、着手できるようになったかもしれないときに呼ぶ。
 * @returns 離席を始める関数。
 */
export function createStartAway(deps: {
  readonly periods: Pick<AwayPeriodRepository, "findOpen" | "start">;
  readonly reader: Pick<AwayReader, "humanTurnIds" | "view">;
  readonly ids: IdGenerator;
  readonly clock: Clock;
  readonly version: ServerVersion;
  readonly onSaved: () => void;
  readonly onMayStart: () => void;
}): StartAway {
  return () => {
    const open = deps.periods.findOpen();
    if (open !== undefined) return deps.reader.view(open);
    const result = deps.periods.start({
      id: deps.ids.generate(),
      at: deps.clock.now(),
      tag: deps.version.tag,
      commit: deps.version.commit,
      turnsAtStart: deps.reader.humanTurnIds(),
    });
    if (result.started && result.turnedOnAutoRun) {
      deps.onSaved();
      deps.onMayStart();
    }
    return deps.reader.view(result.period);
  };
}
