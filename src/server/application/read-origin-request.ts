import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { PullRequestTarget } from "@/server/application/ports/pull-request-intake-store";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { ReviewOriginResolver } from "@/server/application/resolve-review-origin";
import { reviewDesignOf } from "@/server/application/review-design";
import {
  NO_MEASURE,
  type SplitParentDeps,
  withParentMeasure,
} from "@/server/application/split-parent-records";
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
 * 設計で分けたサブ項目なら、親の要件の分を足す(`withParentMeasure`)。設計も渡す(`reviewDesignOf`)。
 *
 * @param deps PR を作った項目を引く関数と、分割、実行、要件、設計、修正依頼の保存先。
 * @returns 元の依頼を読む関数。
 */
export function createReadOriginRequest(
  deps: SplitParentDeps & {
    readonly runDesigns: Pick<
      RunDesignRepository,
      "findByRun" | "findLatestOfFlow"
    >;
    readonly origins: Pick<ReviewOriginResolver, "originForHandoff">;
    readonly changeRequests: Pick<
      ChangeRequestRepository,
      "listStartedByWorkItem"
    >;
  },
): ReadOriginRequest {
  return (target, reviewItemId) => {
    const origin = deps.origins.originForHandoff(target, reviewItemId);
    if (origin === null || !origin.verified) return null;
    const { item, originRunId } = origin;
    const run = deps.runs.findById(originRunId);
    const requirements =
      run === undefined
        ? undefined
        : deps.runRequirements.findLatestOfFlow(workTreeOwnerId(run));
    const measure = withParentMeasure(
      deps,
      item.id,
      requirements !== undefined && documentApproved(requirements)
        ? requirements
        : NO_MEASURE,
    );
    return {
      title: item.title,
      description: item.description,
      acceptanceCriteria: measure.acceptanceCriteria,
      constraints: measure.constraints,
      inherited: measure.inherited === true,
      outOfScope: measure.outOfScope,
      summary: measure.summary,
      openQuestions: measure.openQuestions,
      design: run === undefined ? null : reviewDesignOf(deps, run, item.id),
      requests: humanRequestsOf(
        deps.changeRequests
          .listStartedByWorkItem(item.id)
          .filter((request) => request.originRunId === originRunId),
      ),
    };
  };
}
