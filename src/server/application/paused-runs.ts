import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENTS,
} from "@/server/domain/gate-document";
import { usageLimitEndMs } from "@/server/domain/usage-limit";

type RecordedRateLimit = ReturnType<FactoryStatus["lastRateLimit"]>;

/**
 * 生きている一時停止の実行を返す。
 *
 * 実行が一時停止でも、作業項目が一時停止でないもの(消した項目、ほかの状態へ移った項目)は除く。
 * そうした実行は、再開しても作業項目を進行中にできないため。
 *
 * @param deps 実行と作業項目の保存先。
 * @returns 一時停止の実行。開始の古い順。
 */
export function livePausedRuns(deps: {
  readonly runs: Pick<RunRepository, "listPaused">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
}): readonly Run[] {
  return deps.runs
    .listPaused()
    .filter(
      (run) => deps.workItems.findById(run.workItemId)?.status === "paused",
    );
}

/**
 * 要件か設計の門で、人の承認を待っている実行の数を返す。PR の確認待ちの上限に数える。
 *
 * 承認して「再開」を押した後の実行は、もう人を待っていないので数えない。
 * 承認せずに押した「再開」は、実行が同じ理由で止め直して消すので、待ち続ける実行は数える。
 *
 * @param paused 生きている一時停止の実行(`livePausedRuns`)。
 */
export function countGateReviews(paused: readonly Run[]): number {
  return paused.filter(
    (run) =>
      GATE_DOCUMENT_NAMES.some(
        (document) => GATE_DOCUMENTS[document].reviewReason === run.pauseReason,
      ) && run.resumeRequestedAt === null,
  ).length;
}

/**
 * 利用の上限で止めた実行を、ファクトリーが自分で再開してよくなる時刻を返す。
 *
 * @param run 一時停止の実行。
 * @returns 解除の時刻(UTC のミリ秒)。利用の上限で止めた実行でないか、止めた時刻がなければ null。
 */
export function autoResumeAtMs(
  run: Pick<Run, "pauseReason" | "pausedAt" | "resumeAt">,
): number | null {
  return run.pauseReason === "usage_limit" && run.pausedAt !== null
    ? usageLimitEndMs(run.resumeAt, run.pausedAt)
    : null;
}

/**
 * 一時停止の実行を、この Mac の前で誰かが何かをしなくても、ファクトリーが再開するかを答える。
 *
 * 再開するのは、利用者が「再開」を押した実行と、利用の上限が解けたら自分で再開する実行(`autoResumeAtMs`)。
 * 利用者が止めた実行と、人の判断を待つ実行(CI のファイルの変更の承認と、要件と設計の確認。`isDecisionPauseReason`)は、人が操作するまで再開しない。
 * 時刻が過ぎたか、着手を控える理由が解けたかは見ない。待てば再開するかだけを答える。
 *
 * @param run 一時停止の実行。
 * @returns 人の操作なしで、待てば再開するなら true。
 */
export function resumesByItself(run: Run): boolean {
  return run.resumeRequestedAt !== null || autoResumeAtMs(run) !== null;
}

/**
 * 利用の上限の解除の時刻を、最後の知らせと、利用の上限で一時停止した実行から集める。
 *
 * 一時停止した実行からも集めるのは、サーバーを起こし直してメモリの知らせが消えても、解除まで着手を控えるため。
 * 利用者の一時停止でも、解除の時刻(`resumeAt`)を持つものは集める。利用の上限の一時停止を、中止して元に戻したものである。
 * 知らせは、`rejected` だけを上限とみなす。`allowed_warning` は、まだ使えるため。
 *
 * @param rateLimit 最後に記録した利用の上限の知らせ。なければ null。
 * @param paused 生きている一時停止の実行(`livePausedRuns`)。
 * @returns 解除の時刻(UTC のミリ秒)の並び。上限に達していなければ空。
 */
export function usageLimitEndsMs(
  rateLimit: RecordedRateLimit,
  paused: readonly Run[],
): number[] {
  return [
    ...(rateLimit?.info.status === "rejected"
      ? [usageLimitEndMs(rateLimit.info.resetsAt, rateLimit.recordedAt)]
      : []),
    ...paused.flatMap((run) => {
      // 利用の上限の一時停止を中止して元に戻した実行は、利用者の一時停止だが、中止が残した解除の時刻を持つ。
      const end = autoResumeAtMs(run) ?? run.resumeAt?.getTime() ?? null;
      return end === null ? [] : [end];
    }),
  ];
}
