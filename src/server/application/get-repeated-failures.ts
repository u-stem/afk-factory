import type { RepeatedFailureSource } from "@/server/application/ports/repeated-failure-source";
import type { MetricsPeriod } from "@/server/domain/metrics";
import {
  findRepeatedFailures,
  type Grouping,
  type RepeatedFailures,
} from "@/server/domain/repeated-failures";

export type GetRepeatedFailures = (period: MetricsPeriod) => RepeatedFailures;

/**
 * 期間の中で繰り返している失敗を返すユースケースを作る。
 *
 * 読むだけで、何も書かず、作業項目も作らない。
 *
 * @param deps 失敗した実行を読む ports(`source`)と、同じ失敗の分け方(`grouping`)。
 * @returns 期間を受け取り、繰り返している失敗を返す関数。
 */
export function createGetRepeatedFailures(deps: {
  readonly source: RepeatedFailureSource;
  readonly grouping: Grouping;
}): GetRepeatedFailures {
  return (period) =>
    findRepeatedFailures(deps.source.read(period), deps.grouping);
}
