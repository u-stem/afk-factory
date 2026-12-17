import {
  tooltipPlacement,
  tooltipStyle,
} from "@/client/features/stats/lib/chart-tooltip";
import type { TrendBucket } from "@/client/features/stats/lib/stats-chart";

/**
 * 選んだ区切りの吹き出し。区切りの名前と、数の行を出す。
 *
 * 選んだ区切りの横に、グラフの上端に揃えて置く。左半分の区切りは右に、右半分の区切りは左に置き、選んだ区切りを覆わない。
 * 幅は、置く側に残った幅までで、名前は折り返す。数は折り返さない。
 * 遅れも動きもなく、すぐ出る。指す操作は受けない。読み上げには出さない(同じ文を、画面に出ない行が伝える)。
 * 置く側の決めは `tooltipPlacement` にあり、画面の大きさは測らない。
 *
 * @param bucket 選んだ区切りの中身。
 * @param index 選んだ区切りの位置。
 * @param count 区切りの数。
 */
export function TrendTooltip({
  bucket,
  index,
  count,
}: {
  bucket: TrendBucket;
  index: number;
  count: number;
}) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute top-0 z-10 w-max rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
      style={tooltipStyle(tooltipPlacement(index, count))}
    >
      <p className="font-medium tabular-nums">{bucket.label}</p>
      <dl className="mt-1 grid gap-y-0.5">
        {bucket.lines.map((line) => (
          <div key={line.name} className="flex justify-between gap-3">
            <dt className="min-w-0 break-words text-muted-foreground">
              {line.name}
            </dt>
            <dd className="shrink-0 whitespace-nowrap tabular-nums">
              {line.value}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
