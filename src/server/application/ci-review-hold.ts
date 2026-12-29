import type { FindingFixProgress } from "@/server/application/finding-fix-progress";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { PullRequestWaits } from "@/server/application/pull-request-waits";
import type { QueryBackoff } from "@/server/application/query-backoff";
import type { PullRequestReviewItems } from "@/server/application/resolve-review-origin";
import type {
  QueuedReviewHold,
  ReviewResolutionHold,
} from "@/server/application/review-resolution-hold";
import { CI_REVIEW_GRACE_MS } from "@/server/domain/ci-failure-cause";
import type { CiRepairFacts } from "@/server/domain/ci-repair";
import type { WorkItem } from "@/server/domain/work-item";

/**
 * CI の失敗を直し始める前に、PR のレビューが片づいているかを答える。
 *
 * @param item PR のタスク。確認待ちのもの。
 * @param origin PR を作った実行。
 * @param headSha 失敗を見つけた、先頭のコミット。
 * @returns `pending` は、ファクトリーが、レビューかその指摘の扱いを進めるのを待つこと。`unsent` は、人が片づける下書きか未送信のレビューだけを待つこと。`needs_person` は、レビューかその指摘の扱いが、人が動くまで進まないこと。`not_fixed` は、この先頭の指摘が、修正されないまま残ること。`unreadable` は、記録を読めないこと。
 */
export type CiReviewHold = (
  item: WorkItem,
  origin: Run,
  headSha: string,
) => CiRepairFacts["review"];

/**
 * CI の失敗を直し始める前に、PR のレビューが片づいているかを答える関数を作る。何も書かない。
 *
 * レビューは CI の失敗も指摘にする。レビューと別に直し始めると、同じ失敗を二重に直すため、レビューの扱いが決まるまで待つ。
 * 次のどれかのときに待つ。
 * - 確認待ちの PR の待ち(`PullRequestWaits.reviewWaitOf`)がある。着手待ち、実行中、一時停止、入力待ちのレビューと、指摘の修正の待ちを含む
 *   - 解く側が人なら、待てば進むように見せないよう、`needs_person` と答える
 * - 衝突の自動の解消が待つ、指摘の扱い待ちがある(`ReviewResolutionHold`)
 *   - 人が片づける下書きと未送信のレビューも含む。それだけを待つときは、待てば進むように見せないよう、`unsent` と答える
 * - 自動で頼んだレビューのタスクが、まだできていない。`CI_REVIEW_GRACE_MS` まで待つ
 * 待つものがないのに、今の先頭を読んだレビューに指摘があれば、その指摘は修正に渡らなかったか、直らなかったものである。
 *
 * @param deps PR の待ちと、指摘を渡すかの判断の待ちと、レビューのタスクを読む関数、実行と設定の保存先、時刻、例外の渡し先。
 */
export function createCiReviewHold(deps: {
  readonly waits: Pick<PullRequestWaits, "reviewWaitOf">;
  readonly reviewHold: ReviewResolutionHold;
  readonly findingFixes: Pick<FindingFixProgress, "handoffUndecided">;
  readonly reviewLinks: Pick<PullRequestReviewItems, "reviewItemsOf">;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
}): CiReviewHold {
  // 自動で頼んだレビューのタスクが、これからできるかもしれないか。
  const awaitsItem = ({ autoReviewReasons, finishedAt }: Run): boolean =>
    deps.settings.get().pullRequestReview &&
    autoReviewReasons !== null &&
    autoReviewReasons.length > 0 &&
    finishedAt !== null &&
    deps.clock.now().getTime() - finishedAt.getTime() < CI_REVIEW_GRACE_MS;

  // レビューのタスクの、いちばん新しい報告が、今の先頭に指摘を残しているか。
  const findingsOf = (
    reviewItemId: string,
    headSha: string,
  ): CiRepairFacts["review"] => {
    const latest = deps.runs
      .listByWorkItem(reviewItemId)
      .find((run) => run.reviewReport !== null || run.reviewReportUnreadable);
    if (latest?.reviewReportUnreadable === true) return "unreadable";
    const report = latest?.reviewReport ?? null;
    return report !== null &&
      report.headSha === headSha &&
      report.findings.length > 0
      ? "not_fixed"
      : "settled";
  };

  // レビューのタスクを、ファクトリーが進めているか。
  const movesByFactory = ({ id, status }: WorkItem): boolean => {
    if (status === "running") return true;
    const latest = deps.runs.listByWorkItem(id)[0];
    return (
      latest !== undefined && deps.findingFixes.handoffUndecided(latest.id)
    );
  };

  return (item, origin, headSha) => {
    try {
      const { repository, repositoryId, prNumber } = origin;
      const wait = deps.waits.reviewWaitOf(item, origin);
      if (wait !== null) {
        return wait.actor === "person" ? "needs_person" : "pending";
      }
      if (prNumber === null) return "settled";
      const { items } = deps.reviewLinks.reviewItemsOf(item, {
        repository,
        repositoryId,
        prNumber,
      });
      if (deps.reviewHold(origin)) {
        return items.some(movesByFactory) ? "pending" : "unsent";
      }
      if (items.length === 0) return awaitsItem(origin) ? "pending" : "settled";
      const found = items.map(({ id }) => findingsOf(id, headSha));
      return (
        found.find((each) => each === "unreadable") ??
        found.find((each) => each === "not_fixed") ??
        "settled"
      );
    } catch (error) {
      deps.onError(error);
      return "unreadable";
    }
  };
}

/**
 * 並んでいる依頼を、PR のレビューのために待たせるかを答える関数を作る。何も書かない。
 *
 * 衝突の解消だけの依頼は、`reviewHold` の答えに従う。
 * 落ちた CI の修正だけの依頼は、直し始める前の確かめ(`CiReviewHold`)と同じに、レビューがすべて片づくまで待たせる。
 * 並べた後にレビューが始まると、同じ失敗を、指摘の修正と二重に直すため。片づいても指摘が残る依頼は、見張り(`repair-failed-ci.ts`)が取り下げる。
 *
 * @param deps 衝突の解消を待たせるかの答え、CI の修正の前のレビューの様子、タスクと実行の保存先。
 */
export function createQueuedReviewHold(deps: {
  readonly reviewHold: ReviewResolutionHold;
  readonly ciReviewHold: CiReviewHold;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "lastPushedSha">;
}): QueuedReviewHold {
  return (origin, forCi) => {
    if (!forCi) return deps.reviewHold(origin);
    const item = deps.workItems.findById(origin.workItemId);
    // push の記録がない PR には、CI の修正を並べない。空の値は、どのレビューの版にも合わない。
    const headSha = deps.runs.lastPushedSha(origin.id) ?? "";
    return (
      item !== undefined &&
      deps.ciReviewHold(item, origin, headSha) !== "settled"
    );
  };
}

/**
 * 着手の確かめに渡す、並んでいる依頼を待たせるかの答えを作る。何も書かない。
 *
 * `reviewHold` の答えに加えて、GitHub への問い合わせを控えている間も、落ちた CI の修正だけの依頼を待たせる。
 * 修正の実行は、始めるときにログを読む。控えている間に始めると、読めずに失敗し、直した回数を使うため。
 * 待ちの理由の文には、レビューを待つと書かせないので、`reviewHold` とは分ける。
 *
 * @param deps レビューのために待たせるかの答え、PR の取り込みと同じ、問い合わせを控える時刻、時計。
 */
export function createQueuedStartHold(deps: {
  readonly reviewHold: QueuedReviewHold;
  readonly backoff: Pick<QueryBackoff, "untilMs">;
  readonly clock: Clock;
}): QueuedReviewHold {
  return (origin, forCi) =>
    (forCi && deps.clock.now().getTime() < deps.backoff.untilMs()) ||
    deps.reviewHold(origin, forCi);
}
