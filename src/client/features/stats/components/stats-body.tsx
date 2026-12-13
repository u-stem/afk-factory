import type { Stats } from "@/client/features/stats/api/stats-api";
import { StatsLayout } from "@/client/features/stats/components/stats-layout";
import { TrendChart } from "@/client/features/stats/components/trend-chart";
import {
  chartModel,
  trendTitle,
} from "@/client/features/stats/lib/stats-chart";
import {
  pullRequestDetails,
  pullRequestTiles,
  reviewDetails,
  reviewTiles,
} from "@/client/features/stats/lib/stats-view";

/**
 * 「PR」のタブの本文。終わった PR の大きな数字、推移、明細を並べる。
 *
 * 数字の意味と数え方は `docs/guide/metrics.md` にある。この画面の決まりは `docs/ui/stats.md` にある。
 * `stats` は、枠のルートが読んだ数字である。タブを移っても、読み直さない。
 */
export function PullRequestStats({ stats }: { stats: Stats }) {
  return (
    <StatsLayout
      tiles={pullRequestTiles(stats.metrics)}
      chartTitle={trendTitle(stats.series.by)}
      chart={
        <TrendChart
          model={chartModel(stats.series, stats.range.until, "pullRequests")}
        />
      }
      details={pullRequestDetails(stats.metrics)}
    />
  );
}

/**
 * 「レビュー」のタブの本文。レビューの大きな数字、推移、明細を並べる。
 *
 * `stats` は、枠のルートが読んだ数字である。タブを移っても、読み直さない。
 */
export function ReviewStats({ stats }: { stats: Stats }) {
  return (
    <StatsLayout
      tiles={reviewTiles(stats.metrics)}
      chartTitle={trendTitle(stats.series.by)}
      chart={
        <TrendChart
          model={chartModel(stats.series, stats.range.until, "reviews")}
        />
      }
      details={reviewDetails(stats.metrics)}
    />
  );
}
