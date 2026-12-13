import { TrendChartView } from "@/client/features/stats/components/trend-chart-view";
import { useChartSelection } from "@/client/features/stats/hooks/use-chart-selection";
import type { ChartModel } from "@/client/features/stats/lib/stats-chart";

/**
 * 区切りごとの棒グラフ(終わった PR か、レビュー)。指した区切りと、キーで選んだ区切りの数を、上の読み出しに出す。
 *
 * 見た目は `TrendChartView` が持つ。ここは、選んでいる区切りの状態だけを持つ。
 * 選びは、区切りの始まりの日で持つ。読み直した後も、同じ日を指す。その日の区切りがなくなったら、外れる。
 */
export function TrendChart({ model }: { model: ChartModel }) {
  const { selected, handlers } = useChartSelection(
    model.bars.map((bar) => bar.since),
  );
  return (
    <TrendChartView model={model} selected={selected} handlers={handlers} />
  );
}
