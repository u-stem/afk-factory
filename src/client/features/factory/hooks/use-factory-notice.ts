import type { Factory } from "@/client/features/factory/api/factory-api";
import { useUpdateOutage } from "@/client/features/factory/hooks/use-update-outage";
import {
  factoryStatusLine,
  type StatusLine,
} from "@/client/features/factory/lib/factory-status-line";
import { STALE_NOTICE_DELAY_MS } from "@/client/features/factory/lib/live-polling";
import type { UpdateOutage } from "@/client/features/factory/lib/update-outage";
import { useDelayedTrue } from "@/client/hooks/use-delayed-true";
import { useMinuteClock } from "@/client/hooks/use-minute-clock";
import { useStaleData } from "@/client/hooks/use-stale-data";

/**
 * ファクトリーの知らせに出す1行を決める。画面の上端の知らせと、離席中の幕の注記が使う。幕は、内部エラーの急増を除いた状態を渡す。
 *
 * 読み直しに失敗して、前に読めた内容を出している状態が `STALE_NOTICE_DELAY_MS` より長く続いたら、その文を先に出す(`useStaleData`)。
 * 一度の失敗では出さない。次の読み直しで解ければ、知らせは出入りしない。
 * サーバーが更新で止まっている間は、前の内容の知らせに代えて、更新中の知らせを出す(`useUpdateOutage`)。
 * 解除の時刻などの書き方が変わるよう、1分ごとに描き直す。
 *
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 * @returns `line` は出す行(伝えることがなければ null)。`outage` はサーバーが答えない間の、更新の見せ方。
 */
export function useFactoryNotice(factory: Factory | null): {
  readonly line: StatusLine | null;
  readonly outage: UpdateOutage;
} {
  // 解除の時刻が今日かの判断に使う。時刻の表示は1分ごとに替える。
  const now = useMinuteClock(true);
  const stale = useDelayedTrue(useStaleData(), STALE_NOTICE_DELAY_MS);
  const outage = useUpdateOutage(factory?.update.kind ?? null);
  return {
    line: factoryStatusLine(factory, new Date(now), stale, outage),
    outage,
  };
}
