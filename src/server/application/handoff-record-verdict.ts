import type { Clock } from "@/server/application/ports/clock";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type { HandoffCandidate } from "@/server/application/ports/review-handoff-store";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { ReviewOriginResolver } from "@/server/application/resolve-review-origin";
import type { FactorySettings } from "@/server/domain/factory-settings";
import {
  judgeHandoffFromRecords,
  postStandingForHandoff,
} from "@/server/domain/review-handoff";

/**
 * 指摘を渡す判断を、記録だけから決める(`judgeHandoffFromRecords`)。材料は、読むたびに、保存先と設定から読み直す。
 *
 * 次の4つが、同じ判断を使う。条件を変えると、どれの結果も変わる。何も書かない。
 *
 * - 指摘を渡す段(`createHandOffReviewFindings`)
 * - レビューの項目が、渡すのを待っているかを決める読み(`createFindingFixProgress`)
 * - 自動の修正に渡らない指摘の読み(`createFindUnhandedFindings`)
 * - 衝突の自動の解消を待たせるかの判断(`createReviewResolutionHold`)
 *
 * @param deps 作業項目、PR の記録、元の項目を引く関数、実行、時刻。
 * @param candidate 判断していないレビューの実行。
 * @param settings 今の設定。
 * @returns 判断と、レビューの項目と、元の項目。レビューの項目が消えていれば undefined。
 */
export function handoffVerdictFromRecords(
  deps: {
    readonly workItems: Pick<WorkItemRepository, "findById">;
    readonly pullRequests: Pick<PullRequestIntakeStore, "findByWorkItem">;
    readonly origins: Pick<ReviewOriginResolver, "originForHandoff">;
    readonly runs: Pick<RunRepository, "lastPushedSha">;
    readonly clock: Clock;
  },
  candidate: HandoffCandidate,
  settings: FactorySettings,
) {
  const item = deps.workItems.findById(candidate.reviewItemId);
  // 項目が消えていれば、判断しない。次の回は、候補に挙がらない。
  if (item === undefined) return undefined;
  const target = deps.pullRequests.findByWorkItem(candidate.reviewItemId);
  const origin = deps.origins.originForHandoff(target, candidate.reviewItemId);
  return {
    item,
    origin,
    verdict: judgeHandoffFromRecords({
      report: candidate.report,
      settings: { reviewFindingFix: settings.reviewFindingFix },
      reviewStatus: item.status,
      origin:
        origin === null
          ? null
          : {
              verified: origin.verified,
              current: origin.current,
              status: origin.item.status,
              kind: origin.item.kind,
            },
      trusted: candidate.trusted,
      ageMs: deps.clock.now().getTime() - candidate.finishedAt.getTime(),
      post: postStandingForHandoff(
        candidate.post,
        settings.pullRequestReviewPosting,
        candidate.postRequested,
      ),
      rounds: candidate.rounds,
      lastPushedSha:
        origin === null ? null : deps.runs.lastPushedSha(origin.originRunId),
    }),
  };
}
