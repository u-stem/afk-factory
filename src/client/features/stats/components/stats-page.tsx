import { Page } from "@/client/components/page";
import type { Stats } from "@/client/features/stats/api/stats-api";
import { PeriodSelect } from "@/client/features/stats/components/period-select";
import { StatDetails } from "@/client/features/stats/components/stat-details";
import { StatTiles } from "@/client/features/stats/components/stat-tiles";
import { StatsSection } from "@/client/features/stats/components/stats-section";
import { TrendChart } from "@/client/features/stats/components/trend-chart";
import {
  chartModel,
  trendTitle,
} from "@/client/features/stats/lib/stats-chart";
import type { StatsPeriod } from "@/client/features/stats/lib/stats-period";
import {
  detailGroups,
  statTiles,
} from "@/client/features/stats/lib/stats-view";

/**
 * 統計の画面。期間の数字を、4つの大きな数字、区切りごとの推移、明細の順に並べる。
 *
 * 数字の意味と数え方は `docs/guide/metrics.md` にある。この画面の決まりは `docs/ui/stats.md` にある。
 * `period` は選んでいる期間、`stats` は読んだ数字、`onChangePeriod` は期間を選んだときに呼ぶ関数である。
 */
export function StatsPage({
  period,
  stats,
  onChangePeriod,
}: {
  period: StatsPeriod;
  stats: Stats;
  onChangePeriod: (period: StatsPeriod) => void;
}) {
  return (
    <Page
      title="統計"
      toolbar={<PeriodSelect period={period} onChange={onChangePeriod} />}
    >
      <div className="mt-9">
        <StatTiles tiles={statTiles(stats.metrics)} />
      </div>
      {/* グラフが、上の余白(pt-4)を持つ。上の読み出しの行を含めて、線との間を詰めるため。 */}
      <StatsSection title={trendTitle(stats.series.by)} flush>
        <TrendChart model={chartModel(stats.series, stats.range.until)} />
      </StatsSection>
      {/* 行(`SettingRow`)が、上の余白(py-6)を持つ。 */}
      <StatsSection title="明細" flush>
        <StatDetails groups={detailGroups(stats.metrics)} />
      </StatsSection>
    </Page>
  );
}
