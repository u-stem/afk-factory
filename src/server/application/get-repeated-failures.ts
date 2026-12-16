import type { RepeatedFailureSource } from "@/server/application/ports/repeated-failure-source";
import type { MetricsPeriod } from "@/server/domain/metrics";
import {
  findRepeatedFailures,
  type Grouping,
  type RepeatedFailures,
} from "@/server/domain/repeated-failures";

/** 繰り返している失敗の絞り込み。省くと、絞らない。 */
export type RepeatedFailuresFilter = {
  /** 起動の1回でも、この版の claude を使った、失敗した実行だけを数える。 */
  readonly claudeCodeVersion?: string | undefined;
};

export type GetRepeatedFailures = (
  period: MetricsPeriod,
  filter?: RepeatedFailuresFilter,
) => RepeatedFailures;

/**
 * 期間の中で繰り返している失敗を返すユースケースを作る。
 *
 * 読むだけで、何も書かず、作業項目も作らない。
 * 版で絞るときは、絞った実行だけで、しきい値と数を数える。
 *
 * @param deps 失敗した実行を読む ports(`source`)と、同じ失敗の分け方(`grouping`)。
 * @returns 期間と絞り込みを受け取り、繰り返している失敗を返す関数。
 */
export function createGetRepeatedFailures(deps: {
  readonly source: RepeatedFailureSource;
  readonly grouping: Grouping;
}): GetRepeatedFailures {
  return (period, filter = {}) => {
    const { claudeCodeVersion } = filter;
    const runs = deps.source.read(period);
    return findRepeatedFailures(
      claudeCodeVersion === undefined
        ? runs
        : runs.filter((run) =>
            run.claudeCodeVersions.includes(claudeCodeVersion),
          ),
      deps.grouping,
    );
  };
}
