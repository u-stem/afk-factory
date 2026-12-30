import { Skeleton } from "@/client/components/ui/skeleton";
import { BAR_SHAPE } from "@/client/features/stats/components/trend-bars";
import { ChartGuides } from "@/client/features/stats/components/trend-chart-view";
import { labelsEveryDay } from "@/client/features/stats/lib/stats-chart";
import { waveAt } from "@/client/lib/skeleton-wave";
import { cn } from "@/client/lib/utils";
import type { MetricsSeries } from "@/shared/api-types";

/**
 * 数字を読み込む間の、推移のグラフ。目安の線と底の線はすぐに出し、目盛り、日付、区切りの場所を、淡い形で示す。
 *
 * 区切りは、どれも同じ高さの、低い棒にする。高さを変えると、数のない間に、あるように見えるため。
 * どのタブも、開いたときの推移は棒なので、折れ線の形は持たない。
 * 枠、日付の行、凡例の行の高さは、`TrendChartView` と同じにする。
 *
 * @param by 区切りの単位。
 * @param count 区切りの数。
 */
export function TrendChartSkeleton({
  by,
  count,
}: {
  by: MetricsSeries["by"];
  count: number;
}) {
  // 区切りの、横の位置。左端が 0、右端が 1。
  const xs = Array.from({ length: count }, (_, index) => index / (count - 1));
  return (
    <div className="pt-4">
      <div className="grid grid-cols-[3rem_minmax(0,1fr)]">
        <div className="relative h-40">
          <Skeleton
            className="absolute top-0 left-0 h-2.5 w-4 -translate-y-1/2 rounded-sm"
            style={waveAt(0)}
          />
          <Skeleton
            className="absolute top-1/2 left-0 h-2.5 w-4 -translate-y-1/2 rounded-sm"
            style={waveAt(0)}
          />
          <Skeleton
            className="absolute bottom-0 left-0 h-2.5 w-2 translate-y-1/2 rounded-sm"
            style={waveAt(0)}
          />
        </div>
        <div className="relative flex h-40 items-end border-b border-border">
          <ChartGuides />
          {xs.map((x) => (
            <div key={x} className="flex min-w-0 flex-1 justify-center">
              <Skeleton
                className={cn("h-2.5 rounded-b-none", BAR_SHAPE)}
                style={waveAt(x)}
              />
            </div>
          ))}
        </div>
        <div />
        {labelsEveryDay(by, count) ? (
          <div className="mt-2 flex h-4 items-center">
            {xs.map((x) => (
              <div key={x} className="flex min-w-0 flex-1 justify-center">
                <Skeleton className="h-2.5 w-4 rounded-sm" style={waveAt(x)} />
              </div>
            ))}
          </div>
        ) : (
          <div className="mt-2 flex h-4 items-center justify-between">
            <Skeleton className="h-2.5 w-10 rounded-sm" style={waveAt(0)} />
            <Skeleton className="h-2.5 w-12 rounded-sm" style={waveAt(1)} />
          </div>
        )}
      </div>
      <div className="mt-4 text-note">{"\u00a0"}</div>
    </div>
  );
}
