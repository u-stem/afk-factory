import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { PullRequestTarget } from "@/server/application/ports/pull-request-intake-store";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import type { ReviewOriginResolver } from "@/server/application/resolve-review-origin";
import { documentApproved } from "@/server/domain/gate-document";
import {
  humanRequestsOf,
  type OriginRequest,
} from "@/server/domain/origin-request";
import { workTreeOwnerId } from "@/server/domain/run";

/**
 * レビューする PR を作った作業項目の、元の依頼を読む関数。
 *
 * @param target レビューする PR。
 * @param reviewItemId レビューの項目の ID。
 * @returns 元の依頼。ファクトリーの記録で、PR を作った作業項目が決まらなければ null。
 */
export type ReadOriginRequest = (
  target: PullRequestTarget,
  reviewItemId: string,
) => OriginRequest | null;

/**
 * レビューする PR を作った作業項目の、元の依頼を読むユースケースを作る。
 *
 * どの作業項目が作った PR かは、保存した記録だけで決める(`originForHandoff`)。PR の題と本文は見ない。
 * リポジトリの GitHub の ID で確かめられない結びは、使わない。作り直したリポジトリの、無関係な項目の依頼を、物差しにしないためである。
 * 受け入れ条件と守る条件と対象外は、人が承認した要件だけから取る。PR 前のレビューと同じである。
 *
 * @param deps PR を作った項目を引く関数と、実行、要件、修正依頼の保存先。
 * @returns 元の依頼を読む関数。
 */
export function createReadOriginRequest(deps: {
  readonly origins: Pick<ReviewOriginResolver, "originForHandoff">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly requirements: Pick<RunRequirementsRepository, "findLatestOfFlow">;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    "listStartedByWorkItem"
  >;
}): ReadOriginRequest {
  return (target, reviewItemId) => {
    const origin = deps.origins.originForHandoff(target, reviewItemId);
    if (origin === null || !origin.verified) return null;
    const { item, originRunId } = origin;
    const run = deps.runs.findById(originRunId);
    const requirements =
      run === undefined
        ? undefined
        : deps.requirements.findLatestOfFlow(workTreeOwnerId(run));
    const approved =
      requirements !== undefined && documentApproved(requirements)
        ? requirements
        : undefined;
    return {
      title: item.title,
      description: item.description,
      acceptanceCriteria: approved?.acceptanceCriteria ?? [],
      constraints: approved?.constraints ?? [],
      outOfScope: approved?.outOfScope ?? [],
      requests: humanRequestsOf(
        deps.changeRequests
          .listStartedByWorkItem(item.id)
          .filter((request) => request.originRunId === originRunId),
      ),
    };
  };
}
