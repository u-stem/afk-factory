import { type ReactNode, useState } from "react";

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
 * 統計のタブの本文。大きな数字、推移、明細を並べ、その下に、タブごとの節(`children`)を置く。
 *
 * 何を並べるかは、`statsTabView` が決める。ここは、推移に出す数の選び(大きな数字の選び)と、グラフの選びの状態(`TrendChart`)を結ぶだけである。
 * 推移に出す数は、この部品の状態で持つ。期間を替えても残り、タブを移ると先頭の数に戻る(`resolveTrendMetric`)。URL には書かない。
 * 数字の意味と数え方は `docs/reference/metrics.md` にある。この画面の決まりは `docs/ui/stats.md` にある。
 * `tab` は開いているタブ、`stats` は枠のルートが読んだ数字である。タブを移っても、読み直さない。
 */
export function StatsBody({
  tab,
  stats,
  children,
}: {
  tab: StatsTab;
  stats: Stats;
  children?: ReactNode;
}) {
  const [chosen, setChosen] = useState<TrendMetricId | undefined>(undefined);
  const metric = resolveTrendMetric(tab, chosen);
  const view = statsTabView(tab, stats, metric);
  return (
    <StatsLayout
      tiles={view.tiles}
      selected={metric}
      onSelect={setChosen}
      chartTitle={view.chartTitle}
      chart={<TrendChart model={view.chart} />}
      details={view.details}
    >
      {children}
    </StatsLayout>
  );
}
