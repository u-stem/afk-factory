import {
  BoxedRowsSkeleton,
  BoxedSection,
} from "@/client/features/stats/components/boxed-section";
import { StatTilesSkeleton } from "@/client/features/stats/components/stat-tiles";
import { StatsSection } from "@/client/features/stats/components/stats-section";
import { TrendChartSkeleton } from "@/client/features/stats/components/trend-chart-skeleton";
import { OVERVIEW_OUTLINE } from "@/client/features/stats/lib/overview-summary";
import { trendTitle } from "@/client/features/stats/lib/stats-chart";
import {
  statsBuckets,
  type StatsPeriod,
} from "@/client/features/stats/lib/stats-period";
import {
  type StatsTab,
  statsTabLabels,
} from "@/client/features/stats/lib/stats-tabs";

/**
 * 数字を読み込む間の、統計のタブの本文。待ちが続いたときだけ、ルーターが出す。
 *
 * 数字を読まなくても分かるもの(枠、線、名前、見出し)は、本物と同じものをすぐに出す。数字の場所だけを、淡い形で示す。
 * 大きさは、読み終えた後と同じにする。替わるときに、周りの要素を動かさないため。
 * グラフの下は、「概要」の3つの箱だけを示す。ほかのタブは、数字によって節の形が変わるので、示さない。
 * 読み上げには、上端の線(`NavigationProgress`)と同じく、値を持たない進み具合として伝える。
 *
 * @param tab 開くタブ。
 * @param period 選んでいる期間。
 */
export function StatsSkeleton({
  tab,
  period,
}: {
  tab: StatsTab;
  period: StatsPeriod;
}) {
  const { by, count } = statsBuckets(period);
  return (
    <div role="progressbar" aria-label="読み込み中">
      <StatTilesSkeleton labels={statsTabLabels(tab)} />
      <StatsSection title={trendTitle(by)}>
        <TrendChartSkeleton by={by} count={count} />
      </StatsSection>
      {tab === "overview" && (
        <div className="mt-9 grid gap-x-6 gap-y-9 @3xl:grid-cols-3">
          {OVERVIEW_OUTLINE.map(({ tab: other, title, rows }, index) => (
            <BoxedSection key={other} title={title}>
              <BoxedRowsSkeleton
                rows={rows}
                x={index / (OVERVIEW_OUTLINE.length - 1)}
              />
            </BoxedSection>
          ))}
        </div>
      )}
    </div>
  );
}
