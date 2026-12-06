import type { MetricsSource } from "@/server/application/ports/metrics-source";
import {
  computeMetrics,
  type Metrics,
  type MetricsPeriod,
} from "@/server/domain/metrics";

export type GetMetrics = (period: MetricsPeriod) => Metrics;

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
