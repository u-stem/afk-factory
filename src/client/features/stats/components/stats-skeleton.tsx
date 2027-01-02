import {
  BoxedRowsSkeleton,
  BoxedSection,
} from "@/client/features/stats/components/boxed-section";
import { StatTilesSkeleton } from "@/client/features/stats/components/stat-tiles";
import { StatsSection } from "@/client/features/stats/components/stats-section";
import { TrendChartSkeleton } from "@/client/features/stats/components/trend-chart-skeleton";
import { overviewOutline } from "@/client/features/stats/lib/overview-summary";
import {
  type TrendMetricId,
  trendTitle,
} from "@/client/features/stats/lib/stats-chart";
import {
  statsBuckets,
  type StatsCondition,
} from "@/client/features/stats/lib/stats-period";
import { factoryWideNote } from "@/client/features/stats/lib/stats-scope";
import {
  resolveTrendMetric,
  type StatsTab,
  statsTabLabels,
} from "@/client/features/stats/lib/stats-tabs";

/**
 * 数字を読み込む間の、統計のタブの本文。本文と同じ枠が出す。
 *
 * 数字を読まなくても分かるもの(枠、線、名前、見出し)は、本物と同じものをすぐに出す。数字の場所だけを、淡い形で示す。
 * 大きさは、読み終えた後と同じにする。替わるときに、周りの要素を動かさないため。
 * グラフの下は、「概要」の3つの箱だけを示す。ほかのタブは、数字によって節の形が変わるので、示さない。
 * 読み上げには、上端の線(`NavigationProgress`)と同じく、値を持たない進み具合として伝える。
 *
 * @param tab 開くタブ。
 * @param condition 選んでいる期間と絞り込み。
 * @param chosen 選んだ推移の数。選んでいなければ undefined。見出しを、読み終えた後と同じにするために使う。
 */
export function StatsSkeleton({
  tab,
  condition,
  chosen,
}: {
  tab: StatsTab;
  condition: StatsCondition;
  chosen: TrendMetricId | undefined;
}) {
  const { by, count } = statsBuckets(condition.period);
  const outline = overviewOutline(condition);
  const note = factoryWideNote(resolveTrendMetric(tab, chosen), condition);
  return (
    <div role="progressbar" aria-label="読み込み中">
      <StatTilesSkeleton labels={statsTabLabels(tab)} />
      <StatsSection title={trendTitle(by, note)}>
        <TrendChartSkeleton by={by} count={count} />
      </StatsSection>
      {tab === "overview" && (
        <div className="mt-9 grid gap-x-6 gap-y-9 @3xl:grid-cols-3">
          {outline.map(({ tab: other, title, rows }, index) => (
            <BoxedSection key={other} title={title}>
              <BoxedRowsSkeleton rows={rows} x={index / (outline.length - 1)} />
            </BoxedSection>
          ))}
        </div>
      )}
    </div>
  );
}
