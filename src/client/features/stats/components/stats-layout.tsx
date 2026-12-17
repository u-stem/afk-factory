import type { ReactNode } from "react";

import { StatDetails } from "@/client/features/stats/components/stat-details";
import { StatTiles } from "@/client/features/stats/components/stat-tiles";
import { StatsSection } from "@/client/features/stats/components/stats-section";
import type { TrendMetricId } from "@/client/features/stats/lib/stats-chart";
import type {
  DetailColumns,
  StatTile,
} from "@/client/features/stats/lib/stats-view";

/**
 * 統計の「PR」と「レビュー」のタブが共有する、本文の並び。上から、4つの大きな数字、区切りごとの推移、明細の順に置く。
 *
 * `selected` と `onSelect` は、大きな数字の選びである。選んだ数の推移が、`chart` に出る。
 * `chart` は推移のグラフで、`chartTitle` はその節の見出しである。
 * グラフが、上の余白(`pt-4`)を持つ。縦軸の上端の文字が、節の見出しの線に触れないようにするため。
 * 明細は、まとまりごとの節で、見出しの数だけ並ぶ(`StatDetails`)。
 */
export function StatsLayout({
  tiles,
  selected,
  onSelect,
  chartTitle,
  chart,
  details,
}: {
  tiles: readonly StatTile[];
  selected: TrendMetricId;
  onSelect: (metric: TrendMetricId) => void;
  chartTitle: string;
  chart: ReactNode;
  details: DetailColumns;
}) {
  return (
    <>
      <StatTiles tiles={tiles} selected={selected} onSelect={onSelect} />
      <StatsSection title={chartTitle}>{chart}</StatsSection>
      <StatDetails columns={details} />
    </>
  );
}
