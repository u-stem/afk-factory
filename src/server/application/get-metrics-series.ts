import type { Clock } from "@/server/application/ports/clock";
import type { SeriesMetrics } from "@/server/domain/metrics";
import {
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

export type GetMetricsSeries = (
  input: MetricsSeriesInput,
) => GetMetricsSeriesResult;

/**
 * 期間の数字を、連続する区切りごとに返すユースケースを作る。
 *
 * 区切りごとの数字は、同じ期間の数字から、変更の要約の区分(`byChange`)と、PR 前のレビューの数字(`prePrReviews`)と、モデルごとの呼び出し(`modelCalls`)と、差し戻し(`sendBacks`)と、観点ごとの数字(`byAspect`)を除いたものである。計算はここで繰り返さない。
 * これらを除くのは、区切りが100まであり、応答が大きくなるため。区切りごとに読むので、読む分も省く(`MetricsScope`)。
 *
 * @param deps 日付の範囲の数字を返す関数と、今日を決める時計。
 * @returns 問い合わせを受け取り、区切りごとの数字か、区切れない理由を返す関数。
 */
export function createGetMetricsSeries(deps: {
  /** JST の含む両端の日付の範囲の数字。`GET /metrics` の数字から、2つの区分を除いたものと同じ数字を返す。 */
  readonly getSeriesMetrics: (since: string, until: string) => SeriesMetrics;
  readonly clock: Clock;
}): GetMetricsSeries {
  return ({ since, until, by }) => {
    const split = splitDays(
      since,
      until ?? jstDayOf(deps.clock.now().getTime()),
      by,
    );
    if (!split.ok) return split;
    return {
      ok: true,
      value: {
        by,
        buckets: split.value.map((range) => ({
          ...range,
          metrics: deps.getSeriesMetrics(range.since, range.until),
        })),
      },
    };
  };
}
