import { handoffVerdictFromRecords } from "@/server/application/handoff-record-verdict";
import type { Clock } from "@/server/application/ports/clock";
import type { PullRequestSnapshot } from "@/server/application/ports/github-review-pull-requests";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type { ReviewHandoffStore } from "@/server/application/ports/review-handoff-store";
import type { PostableReview } from "@/server/application/ports/review-post-store";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { ReviewOriginResolver } from "@/server/application/resolve-review-origin";
import type { FactorySettings } from "@/server/domain/factory-settings";
import { FINDING_FIX_LIMIT } from "@/server/domain/pull-request-review";
import {
  type HandoffRefusal,
  judgeHandoffFromPullRequest,
} from "@/server/domain/review-handoff";
import type { UnhandedFindings } from "@/server/domain/review-post";

/**
 * これから投稿するレビューの、元の項目の修正に渡さずに残る指摘を答える関数。
 *
 * 渡すとき、まだ決まらないとき、指摘がないとき、ファクトリーが作った PR でないときは null。
 */
export type FindUnhandedFindings = (
  review: Pick<PostableReview, "runId" | "workItemId" | "headSha">,
  snapshot: Pick<PullRequestSnapshot, "state" | "headSha">,
  settings: FactorySettings,
) => UnhandedFindings | null;

/**
 * 渡さずに残る指摘を、投稿の前に求める関数を作る。何も書かず、GitHub も呼ばない。
 *
 * 指摘を渡す段(`createHandOffReviewFindings`)は、投稿が片付いてから判断するので、投稿の時点では、判断の記録がないのがふつうである。
 * 投稿が送れたものとして、その段と同じ判断を求める。すでに判断した実行(あとから人が投稿を頼んだレビュー)は、記録を使う。
 * 投稿の後に変わること(元の項目の実行中に先頭が動いたなど)は、ここでは分からない。
 *
 * @param deps 判断の保存先、作業項目、PR の記録、元の項目を引く関数、実行、時刻。
 * @returns 渡さずに残る指摘を答える関数。`snapshot` は、投稿の直前に読み、ラベルを確かめた PR。`settings` は、今の設定。
 */
export function createFindUnhandedFindings(deps: {
  readonly store: Pick<ReviewHandoffStore, "findByRunId" | "findUndecided">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly pullRequests: Pick<PullRequestIntakeStore, "findByWorkItem">;
  readonly origins: Pick<ReviewOriginResolver, "originForHandoff">;
  readonly runs: Pick<RunRepository, "lastPushedSha">;
  readonly clock: Clock;
}): FindUnhandedFindings {
  return (review, snapshot, settings) => {
    // 元の項目がない PR には、渡す先がない。ほかの人の PR に、ファクトリーの中の事情を書かない。
    const origin = deps.origins.originForHandoff(
      deps.pullRequests.findByWorkItem(review.workItemId),
      review.workItemId,
    );
    if (origin === null) return null;
    const unhanded = (
      count: number,
      reason: HandoffRefusal,
    ): UnhandedFindings | null => (count === 0 ? null : { count, reason });

    const decided = deps.store.findByRunId(review.runId);
    if (decided !== undefined) {
      return decided.outcome === "handed_off"
        ? null
        : unhanded(decided.findingCount, decided.outcome);
    }
    const candidate = deps.store.findUndecided(review.runId);
    if (candidate === undefined) return null;
    const verdict = handoffVerdictFromRecords(
      deps,
      { ...candidate, post: "posted" },
      settings,
    )?.verdict;
    if (verdict === undefined) return null;
    if (verdict.kind === "refuse") {
      return unhanded(candidate.findingCount, verdict.reason);
    }
    // 元の項目を待つ判断は、上限の確かめより先に返る。渡した回数は減らないので、上限に達していれば、待っても渡せない。
    if (verdict.kind === "wait" && candidate.rounds >= FINDING_FIX_LIMIT) {
      return unhanded(candidate.findingCount, "limit_reached");
    }
    // 元の項目を待つ間でも、GitHub の先頭がすでに動いていれば、待っても渡せない。
    const refusal = judgeHandoffFromPullRequest({
      pullRequest: snapshot,
      label: "trusted",
      reviewedHeadSha: review.headSha,
    });
    return refusal === null || refusal === "wait"
      ? null
      : unhanded(candidate.findingCount, refusal);
  };
}
