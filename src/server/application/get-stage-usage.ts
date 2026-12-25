import type {
  StageUsageRecord,
  StageUsageSource,
} from "@/server/application/ports/stage-usage-source";
import type { LimitedStage } from "@/server/domain/stage-limits";

/** 1つの工程の、最近の実績。 */
type StageUsage = {
  /** 何件の記録によるものか。 */
  readonly count: number;
  readonly averageCostUsd: number;
  readonly averageActiveMs: number;
  readonly maxCostUsd: number;
  readonly maxActiveMs: number;
  /** 工程の上限で止まった回数。 */
  readonly stoppedCount: number;
};

/** 工程ごとの、最近の実績。記録のない工程は null で、使った額が 0 だったことと分ける。 */
type StageUsages = Readonly<Record<LimitedStage, StageUsage | null>>;

export type GetStageUsage = () => StageUsages;

// 工程ごとに読む記録の数の上限。期間で切らないのは、あまり動かない工程でも、記録を残すため。
const RECENT_RECORDS = 20;

function usageOf(records: readonly StageUsageRecord[]): StageUsage | null {
  const count = records.length;
  if (count === 0) return null;
  const costs = records.map(({ costUsd }) => costUsd);
  const times = records.map(({ activeMs }) => activeMs);
  const average = (values: readonly number[]) =>
    values.reduce((sum, value) => sum + value, 0) / count;
  return {
    count,
    averageCostUsd: average(costs),
    averageActiveMs: average(times),
    maxCostUsd: Math.max(...costs),
    maxActiveMs: Math.max(...times),
    stoppedCount: records.filter(({ stoppedAtLimit }) => stoppedAtLimit).length,
  };
}

/**
 * 工程ごとの上限を決める材料にする、最近の実績を返すユースケースを作る。
 *
 * 読むたびに計算し、保存しない。見せるためだけに使い、上限を自動で変えることはしない。
 * 何を1件と数えるかは、読み出しの実装(`sqlite-stage-usage-source.ts`)が決める。
 *
 * @param deps 記録の読み出し。
 * @returns 工程ごとの実績を返す関数。新しい順に `RECENT_RECORDS` 件までを使う。
 */
export function createGetStageUsage(deps: {
  readonly stageUsage: StageUsageSource;
}): GetStageUsage {
  const recent = (stage: LimitedStage) =>
    usageOf(deps.stageUsage.listRecent(stage, RECENT_RECORDS));
  return () => ({
    requirements: recent("requirements"),
    design: recent("design"),
    refutation: recent("refutation"),
    refutationAnswer: recent("refutationAnswer"),
    mockup: recent("mockup"),
    prePrReview: recent("prePrReview"),
    prePrReviewTotal: recent("prePrReviewTotal"),
    prePrFix: recent("prePrFix"),
    claimCheck: recent("claimCheck"),
  });
}
