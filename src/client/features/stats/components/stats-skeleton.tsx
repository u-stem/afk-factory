import { Skeleton } from "@/client/components/ui/skeleton";
import { BoxedSection } from "@/client/features/stats/components/boxed-section";
import { StatTilesSkeleton } from "@/client/features/stats/components/stat-tiles";
import { StatsSection } from "@/client/features/stats/components/stats-section";
import { trendTitle } from "@/client/features/stats/lib/stats-chart";
import {
  STATS_TABS,
  type StatsTab,
  statsTabLabels,
} from "@/client/features/stats/lib/stats-tabs";
import type { MetricsSeries } from "@/shared/api-types";

/**
 * 数字を読み込む間の、統計のタブの本文。待ちが続いたときだけ、ルーターが出す。
 *
 * 数字を読まなくても分かるもの(大きな数字の名前、節の見出し)は、すぐに出す。数字とグラフの場所だけを、淡い形で示す。
 * 大きな数字とグラフの高さは、読み終えた後と同じにする。替わるときに、周りの要素を動かさないため。
 * グラフの下は、「概要」の3つの箱だけを示す。ほかのタブは、数字によって節の形が変わるので、示さない。
 * 読み上げには、上端の線(`NavigationProgress`)と同じく、値を持たない進み具合として伝える。
 *
 * @param tab 開くタブ。
 * @param by 推移の区切りの単位。
 */
export function StatsSkeleton({
  tab,
  by,
}: {
  tab: StatsTab;
  by: MetricsSeries["by"];
}) {
  return (
    <div role="progressbar" aria-label="読み込み中">
      <StatTilesSkeleton labels={statsTabLabels(tab)} />
      <StatsSection title={trendTitle(by)}>
        {/* グラフの枠、日付の行、凡例の行の高さは、`TrendChartView` と同じである。 */}
        <div className="pt-4">
          <Skeleton className="h-40" />
          <div className="mt-2 text-xs">{"\u00a0"}</div>
          <div className="mt-4 text-note">{"\u00a0"}</div>
        </div>
      </StatsSection>
      {tab === "overview" && (
        <div className="mt-9 grid gap-x-6 gap-y-9 @3xl:grid-cols-3">
          {STATS_TABS.filter((item) => item.tab !== "overview").map((item) => (
            <BoxedSection key={item.tab} title={item.label}>
              <Skeleton className="h-40 rounded-xl" />
            </BoxedSection>
          ))}
        </div>
      )}
    </div>
  );
}
