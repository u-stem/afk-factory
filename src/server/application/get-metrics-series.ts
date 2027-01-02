import type { Clock } from "@/server/application/ports/clock";
import type { SeriesMetrics } from "@/server/domain/metrics";
import type { MetricsScope } from "@/server/domain/metrics-scope";
import {
  type DayRange,
  jstDayOf,
  type SeriesStep,
  splitDays,
  type SplitFailure,
} from "@/server/domain/metrics-series";

/** 期間の数字の問い合わせ。`until` を省くと、今日(JST)までにする。 */
export type MetricsSeriesInput = {
  readonly since: string;
  readonly until?: string | undefined;
  readonly by: SeriesStep;
};

/** 区切り1つ。`since` と `until` は、含む両端の JST の日付。 */
type MetricsBucket = {
  readonly since: string;
  readonly until: string;
  readonly metrics: SeriesMetrics;
};

type MetricsSeries = {
  readonly by: SeriesStep;
  /** 古い順。 */
  readonly buckets: readonly MetricsBucket[];
};

type GetMetricsSeriesResult =
  | { readonly ok: true; readonly value: MetricsSeries }
  | { readonly ok: false; readonly reason: SplitFailure };

/** 区切りごとの数字を返す。絞り込みを省くと、全体の数字である。 */
export type GetMetricsSeries = (
  input: MetricsSeriesInput,
  scope?: MetricsScope,
) => GetMetricsSeriesResult;

/**
 * 期間の数字を、連続する区切りごとに返すユースケースを作る。
 *
 * 区切りごとの数字は、同じ期間の数字から、期間だけの欄(`PeriodOnlyMetric`)を除いたものである。計算はここで繰り返さない。
 * これらを除くのは、区切りが100まであり、応答が大きくなるため。
 * 区切りごとに記録を読み直さないよう、すべての区切りの数字を、1回で頼む。
 *
 * @param deps 日付の範囲の数字を返す関数と、今日を決める時計。
 * @returns 問い合わせと絞り込みを受け取り、区切りごとの数字か、区切れない理由を返す関数。
 */
export function createGetMetricsSeries(deps: {
  /** 日付の範囲ごとの数字を、同じ順で返す。`GET /metrics` の数字から、期間だけの欄(`PeriodOnlyMetric`)を除いたものと同じ数字である。 */
  readonly getSeriesMetrics: (
    ranges: readonly DayRange[],
    scope?: MetricsScope,
  ) => readonly SeriesMetrics[];
  readonly clock: Clock;
}): GetMetricsSeries {
  return ({ since, until, by }, scope) => {
    const split = splitDays(
      since,
      until ?? jstDayOf(deps.clock.now().getTime()),
      by,
    );
    if (!split.ok) return split;
    const numbers = deps.getSeriesMetrics(split.value, scope);
    const buckets = split.value.map((range, index) => {
      const metrics = numbers[index];
      if (metrics === undefined)
        throw new Error(`No metrics for the bucket from ${range.since}`);
      return { ...range, metrics };
    });
    return { ok: true, value: { by, buckets } };
  };
}
