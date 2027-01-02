import type { ReactNode } from "react";

import type { Stats } from "@/client/features/stats/api/stats-api";
import { StatsLayout } from "@/client/features/stats/components/stats-layout";
import { TrendChart } from "@/client/features/stats/components/trend-chart";
import type { TrendMetricId } from "@/client/features/stats/lib/stats-chart";
import {
  resolveTrendMetric,
  type StatsTab,
  statsTabView,
} from "@/client/features/stats/lib/stats-tabs";

/**
 * 統計のタブの本文。大きな数字と推移を並べ、その下に、タブごとの節(`children`)を置く。
 *
 * 何を並べるかは、`statsTabView` が決める。ここは、推移に出す数の選び(大きな数字の選び)と、グラフの選びの状態(`TrendChart`)を結ぶだけである。
 * `chosen` は、選んだ推移の数である(`useStatsChoices`)。選んでいなければ undefined で、先頭の数を出す(`resolveTrendMetric`)。
 * 数字の意味と数え方は `docs/reference/metrics.md` にある。この画面の決まりは `docs/ui/stats.md` にある。
 * `tab` は開いているタブ、`stats` は枠のルートが読んだ数字である。タブを移っても、読み直さない。
 */
export function StatsBody({
  tab,
  stats,
  chosen,
  onChoose,
  children,
}: {
  tab: StatsTab;
  stats: Stats;
  chosen: TrendMetricId | undefined;
  onChoose: (metric: TrendMetricId) => void;
  children: ReactNode;
}) {
  const metric = resolveTrendMetric(tab, chosen);
  const view = statsTabView(tab, stats, metric);
  return (
    <StatsLayout
      tiles={view.tiles}
      selected={metric}
      onSelect={onChoose}
      chartTitle={view.chartTitle}
      chart={<TrendChart model={view.chart} />}
    >
      {children}
    </StatsLayout>
  );
}
