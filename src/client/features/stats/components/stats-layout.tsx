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
 * 統計のどのタブも共有する、本文の並び。上から、大きな数字、区切りごとの推移、明細、タブごとの節の順に置く。
 *
 * `selected` と `onSelect` は、大きな数字の選びである。選んだ数の推移が、`chart` に出る。
 * `chart` は推移のグラフで、`chartTitle` はその節の見出しである。
 * グラフが、上の余白(`pt-4`)を持つ。縦軸の上端の文字が、節の見出しの線に触れないようにするため。
 * 明細は、まとまりごとの節で、見出しの数だけ並ぶ(`StatDetails`)。明細のないタブ(「概要」「品質」)は、列を渡さない。
 * `children` は、タブごとに違う節である。表や、ほかのタブの要点を置く。
 */
export function StatsLayout({
  tiles,
  selected,
  onSelect,
  chartTitle,
  chart,
  details,
  children,
}: {
  tiles: readonly StatTile[];
  selected: TrendMetricId;
  onSelect: (metric: TrendMetricId) => void;
  chartTitle: string;
  chart: ReactNode;
  details: DetailColumns;
  children?: ReactNode;
}) {
  return (
    <>
      <StatTiles tiles={tiles} selected={selected} onSelect={onSelect} />
      <StatsSection title={chartTitle}>{chart}</StatsSection>
      {details.length > 0 && <StatDetails columns={details} />}
      {children}
    </>
  );
}
