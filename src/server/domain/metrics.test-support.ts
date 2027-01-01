import type { Metrics, SeriesMetrics } from "@/server/domain/metrics";

/**
 * 期間の数字から、区切りごとの数字に入れる分だけを取り出す。
 *
 * @param metrics 期間の数字。
 * @returns 期間だけの欄(`PeriodOnlyMetric`)を除いた数字。
 */
export function toSeriesMetrics(metrics: Metrics): SeriesMetrics {
  const {
    byChange: _byChange,
    prePrReviews: _prePrReviews,
    modelCalls: _modelCalls,
    sendBacks: _sendBacks,
    byAspect: _byAspect,
    stopReasons: _stopReasons,
    internalErrorGroups: _internalErrorGroups,
    ...series
  } = metrics;
  return series;
}
