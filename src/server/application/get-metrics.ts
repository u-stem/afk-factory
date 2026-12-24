import type { MetricsSource } from "@/server/application/ports/metrics-source";
import {
  computeMetrics,
  computeSeriesMetrics,
  type Metrics,
  type MetricsPeriod,
  type SeriesMetrics,
} from "@/server/domain/metrics";

export type GetMetrics = (period: MetricsPeriod) => Metrics;

/** 区切り1つの数字を返す。期間の数字から、`byChange` と `prePrReviews` と `modelCalls` と `sendBacks` と `byAspect` を除いたものと同じである。 */
export type GetSeriesMetrics = (period: MetricsPeriod) => SeriesMetrics;

/**
 * 期間の数字を返すユースケースを作る。
 *
 * @param deps 計算に使うものを読む ports。
 * @returns 期間を受け取り、その数字を返す関数。
 */
export function createGetMetrics(deps: {
  readonly source: MetricsSource;
}): GetMetrics {
  return (period) => computeMetrics(deps.source.read(period, "full"));
}

/**
 * 区切り1つの数字を返すユースケースを作る。
 *
 * 区切りごとの数字が使わない分(変更の要約と、PR 前のレビューと、モデルごとの呼び出しと、差し戻し)は、読まず、数えない。
 * 区切りが100まであり、区切りごとに読むため。数字は、`createGetMetrics` の数字から、その分を除いたものと同じである。
 *
 * @param deps 計算に使うものを読む ports。
 * @returns 期間を受け取り、その数字を返す関数。
 */
export function createGetSeriesMetrics(deps: {
  readonly source: MetricsSource;
}): GetSeriesMetrics {
  return (period) => computeSeriesMetrics(deps.source.read(period, "series"));
}
