import type { MetricsSource } from "@/server/application/ports/metrics-source";
import {
  computeMetrics,
  computeSeriesMetrics,
  type Metrics,
  type MetricsPeriod,
  type SeriesMetrics,
} from "@/server/domain/metrics";

export type GetMetrics = (period: MetricsPeriod) => Metrics;

/** 期間の並びの、期間ごとの数字を返す。期間の数字から、期間だけの欄(`PeriodOnlyMetric`)を除いたものと同じである。 */
export type GetSeriesMetrics = (
  periods: readonly MetricsPeriod[],
) => readonly SeriesMetrics[];

/**
 * 期間の数字を返すユースケースを作る。
 *
 * @param deps 計算に使うものを読む ports。
 * @returns 期間を受け取り、その数字を返す関数。
 */
export function createGetMetrics(deps: {
  readonly source: MetricsSource;
}): GetMetrics {
  return (period) => computeMetrics(deps.source.read(period));
}

/**
 * 期間の並びの、期間ごとの数字を返すユースケースを作る。
 *
 * 記録は、期間ごとに読み直さず、まとめて1回だけ読む(`MetricsSource.readSeries`)。
 * 期間だけの欄(`PeriodOnlyMetric`)の分は、読まず、数えない。数字は、`createGetMetrics` の数字から、その分を除いたものと同じである。
 *
 * @param deps 計算に使うものを読む ports。
 * @returns 期間の並びを受け取り、同じ順の数字を返す関数。
 */
export function createGetSeriesMetrics(deps: {
  readonly source: MetricsSource;
}): GetSeriesMetrics {
  return (periods) =>
    deps.source.readSeries(periods).map((input) => computeSeriesMetrics(input));
}
