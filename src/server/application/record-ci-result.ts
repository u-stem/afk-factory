import type { CiRepairStore } from "@/server/application/ports/ci-repair-store";
import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { InReviewRun } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type {
  PullRequestCi,
  SeenPullRequest,
} from "@/server/application/pull-request-ci";

/**
 * 確認待ちの PR の、先頭のコミットの CI の結果を記録する。例外は投げない。
 *
 * @param origin PR を作った実行。
 * @param headSha PR の先頭のコミット。
 * @param pullRequest 読んだ PR の値。
 */
export type RecordCiResult = (
  origin: Pick<InReviewRun, "id" | "workItemId">,
  headSha: string,
  pullRequest: Pick<SeenPullRequest, "ci" | "ciFailed" | "ciFailedAt">,
) => void;

/**
 * CI の失敗と、通ったことを、先頭のコミットごとに記録するユースケースを作る。
 *
 * PR の取り込みが、CI の進み具合を書いた直後に呼ぶ。すべてのチェックが終わったとき(`PullRequestCi.finishedHead`)だけ、結果を書く。
 * 先頭が替わっていれば、結果を待たずに、前の先頭の失敗を終わらせる。
 * 今の回に CI を読めなければ、結果を書かない。前の回の進み具合だけで、通ったとしないため。
 * 削除の印を付けたタスクには、何も書かない。
 * 記録できなくても、PR の取り込みは続ける。例外は `onError` に渡す。
 *
 * @param deps 失敗の保存先、タスク、CI の進み具合の置き場、時刻と ID の ports、例外の渡し先。
 */
export function createRecordCiResult(deps: {
  readonly ciRepairs: Pick<
    CiRepairStore,
    "recordFailed" | "recordRecovered" | "supersedeOthers"
  >;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly ci: Pick<PullRequestCi, "finishedHead">;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly onError: (error: unknown) => void;
}): RecordCiResult {
  const record: RecordCiResult = (
    { id: originRunId, workItemId },
    headSha,
    { ci, ciFailed, ciFailedAt },
  ) => {
    // 削除の印を付けたタスクは、引けない。
    if (deps.workItems.findById(workItemId) === undefined) return;
    const key = { originRunId, headSha, at: deps.clock.now() };
    deps.ciRepairs.supersedeOthers(key);
    if (ci === undefined || deps.ci.finishedHead(originRunId) !== headSha) {
      return;
    }
    if (ciFailed === true) {
      deps.ciRepairs.recordFailed({
        ...key,
        id: deps.idGenerator.generate(),
        workItemId,
        failedAt: ciFailedAt,
      });
    } else {
      deps.ciRepairs.recordRecovered(key);
    }
  };
  return (...args) => {
    try {
      record(...args);
    } catch (error) {
      deps.onError(error);
    }
  };
}
