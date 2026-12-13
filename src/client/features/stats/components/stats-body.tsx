import type { Stats } from "@/client/features/stats/api/stats-api";
import { StatsLayout } from "@/client/features/stats/components/stats-layout";
import { TrendChart } from "@/client/features/stats/components/trend-chart";
import {
  statsTabView,
  type SummaryTab,
} from "@/client/features/stats/lib/stats-tabs";

/**
 * 統計のタブの本文。大きな数字、推移、明細を並べる。
 *
 * 何を並べるかは、`statsTabView` が決める。ここは、棒グラフの選びの状態(`TrendChart`)を結ぶだけである。
 * 数字の意味と数え方は `docs/guide/metrics.md` にある。この画面の決まりは `docs/ui/stats.md` にある。
 * `tab` は開いているタブ、`stats` は枠のルートが読んだ数字である。タブを移っても、読み直さない。
 */
export function StatsBody({ tab, stats }: { tab: SummaryTab; stats: Stats }) {
  const view = statsTabView(tab, stats);
  return (
    <StatsLayout
      tiles={view.tiles}
      chartTitle={view.chartTitle}
      chart={<TrendChart model={view.chart} />}
      details={view.details}
    />
  );
}
