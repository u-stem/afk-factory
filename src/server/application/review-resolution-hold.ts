import { handoffVerdictFromRecords } from "@/server/application/handoff-record-verdict";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type { ReviewHandoffStore } from "@/server/application/ports/review-handoff-store";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type {
  PullRequestReviewItems,
  ReviewOriginResolver,
} from "@/server/application/resolve-review-origin";
import {
  type ChangeRequest,
  isAutoCiOnly,
  yieldsToReview,
} from "@/server/domain/change-request";

/**
 * ファクトリーが並べた依頼を、PR のレビューのために待たせるかを答える関数。
 *
 * @param origin PR を作った実行。
 */
export type ReviewResolutionHold = (
  origin: Pick<Run, "workItemId" | "repository" | "repositoryId" | "prNumber">,
) => boolean;

/**
 * 並んでいる依頼を、PR のレビューのために待たせるかを答える関数。
 *
 * 落ちた CI の修正だけの依頼は、レビューがすべて片づくまで待つので、衝突の解消とは、別の答えを使う。
 *
 * @param origin PR を作った実行。
 * @param forCi 落ちた CI の修正だけの依頼か。
 */
export type QueuedReviewHold = (origin: Run, forCi: boolean) => boolean;

/**
 * 並んでいる依頼が、レビューの指摘の扱いが決まるまで始まらない、ファクトリーが並べた衝突の解消か CI の修正だけの依頼かを答える。
 *
 * 着手の前に依頼を選ぶ確かめ(`start-next-work-item.ts` の `revisionCandidates`)と、API の待ちの理由が、どちらもこの関数を使う。始めない依頼と、待っていると答える依頼を、食い違わせないため。
 *
 * @param request 並んでいる依頼。
 * @param origin タスクの、PR を作る側の最新の実行。なければ undefined。
 * @param reviewHold 依頼を待たせるかを答える関数。
 */
export function isHeldByReview(
  request: Pick<ChangeRequest, "entries" | "originRunId">,
  origin: Run | undefined,
  reviewHold: QueuedReviewHold,
): boolean {
  return (
    yieldsToReview(request.entries) &&
    origin?.id === request.originRunId &&
    reviewHold(origin, isAutoCiOnly(request.entries))
  );
}

/**
 * 衝突の自動の解消を、レビューの指摘の扱いが決まるまで待たせるかを答える関数を作る。何も書かない。
 *
 * 解消が先頭を進めると、前の先頭を読んだレビューの指摘が、修正に渡らなくなる(`head_moved`)ため。
 * 次のどちらかのときに待つ。
 * - レビューのタスクが進行中である
 * - レビューのタスクが確認待ちで、いちばん新しい実行の指摘を渡すかの判断がまだなく、記録から断るとも決まらない
 * 人が片づける下書きと未送信のレビューがある間も待つ。`FindingFixProgress.handoffUndecided` は、これを待たない。
 * 指摘を渡せる期間(`POST_WINDOW_MS`)を過ぎれば、記録から断ると決まるので、待ちは終わる。
 * 着手待ち(CI 待ち、順番待ち)と一時停止中のレビューは待たない。着手待ちのレビューは、始まるときに、解消した後の先頭を読む。
 * 一時停止中のレビューは、準備のときに決めた先頭で続ける(`reopenReview`)。間に解消が入ると、その指摘は渡らない(`head_moved`)が、いつ再開するか分からないので、解消を先に進める。
 * 「PR のレビュー」が切れている間は、指摘を渡さないので待たない。
 * 記録の値が正しくなくて例外が出たら、`onError` に渡し、待たない。1行の誤りで、解消を止め続けないため。
 *
 * @param deps 設定、タスク、レビューのタスクと元のタスクを引く関数、実行、判断の保存先、PR の記録、時刻、例外の渡し先。
 * @returns 待たせるなら真を返す関数。
 */
export function createReviewResolutionHold(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly origins: Pick<ReviewOriginResolver, "originForHandoff"> &
    Pick<PullRequestReviewItems, "reviewItemsOf">;
  readonly runs: Pick<RunRepository, "lastPushedSha"> & {
    /** `RunRepository.listLatest` のうち、実行の ID だけを読む。 */
    readonly listLatest: (
      workItemIds: readonly string[],
    ) => ReadonlyMap<string, { readonly id: string }>;
  };
  readonly handoffs: Pick<ReviewHandoffStore, "findUndecided">;
  readonly pullRequests: Pick<PullRequestIntakeStore, "findByWorkItem">;
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
}): ReviewResolutionHold {
  const undecided = (reviewItemId: string): boolean => {
    const runId = deps.runs.listLatest([reviewItemId]).get(reviewItemId)?.id;
    if (runId === undefined) return false;
    const candidate = deps.handoffs.findUndecided(runId);
    if (candidate === undefined) return false;
    const decision = handoffVerdictFromRecords(
      deps,
      candidate,
      deps.settings.get(),
    );
    return decision !== undefined && decision.verdict.kind !== "refuse";
  };

  return ({ workItemId, repository, repositoryId, prNumber }) => {
    try {
      if (prNumber === null || !deps.settings.get().pullRequestReview) {
        return false;
      }
      const item = deps.workItems.findById(workItemId);
      if (item === undefined) return false;
      return deps.origins
        .reviewItemsOf(item, { repository, repositoryId, prNumber })
        .items.some(
          (review) =>
            review.status === "running" ||
            (review.status === "reported" && undecided(review.id)),
        );
    } catch (error) {
      deps.onError(error);
      return false;
    }
  };
}
