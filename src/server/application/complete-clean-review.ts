import type { FindingFixProgress } from "@/server/application/finding-fix-progress";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type { ReviewPostStore } from "@/server/application/ports/review-post-store";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { judgeConfirm } from "@/server/domain/investigation";
import { isCleanReport } from "@/server/domain/pull-request-review";
import { latestImplementationRun } from "@/server/domain/run";

/** 指摘がなかったレビューの項目を、ファクトリーが完了にする関数と、それを待っているかを答える関数の組。 */
export type CleanReviewCompletion = {
  /**
   * 確認待ちのレビューの項目が、何も見つけず、GitHub に書き終えていれば、完了にする。
   *
   * 条件を満たさなければ、何もしない。完了にした項目に呼んでも、何もしない。投げない。
   *
   * @param workItemId レビューの項目の ID。
   */
  readonly complete: (workItemId: string) => void;
  /**
   * 確認待ちのレビューの項目が、何も見つけておらず、GitHub への投稿が片づくのを待っているかを答える。
   *
   * 投稿が片づけば、`complete` が完了にするので、人の出番ではない。投稿が決まった形で終わらなければ(止めた、下書き、失敗など)、人の出番になる。
   * 「PR のレビュー」か「レビューの投稿」が切れていれば、投稿は来ないので、待っていない。
   *
   * @param workItemId レビューの項目の ID。
   * @returns 待っていれば true。読めなかったときは false。
   */
  readonly awaitsPost: (workItemId: string) => boolean;
};

// 投稿が、まだ片づいていないだけの状態。ここから先は、次の回までに、投稿が決まる。
// 書いていない(記録がない)、書き込みの途中、結果が分からない。
const UNSETTLED_POSTS: readonly (string | undefined)[] = [
  undefined,
  "posting",
  "unknown",
];

/**
 * 指摘がなかったレビューの項目を、ファクトリーが完了にするユースケースを作る。
 *
 * 次をすべて満たすときだけ、確認待ちから完了へ移す。
 * - 人が「完了にする」を押せる項目と実行である(`judgeConfirm`)。最新の実行が成功で、報告を持ち、確認待ちである
 * - 報告が、最後まで終えた決まった形で、省いたものがなく、指摘も確かめていないこともない(`isCleanReport`)
 * - レビューが GitHub に書き終えている(投稿の状態が `posted`)。下書き、止めた、投稿しなかった、失敗は含まない
 * - ラベルの付け直しも、再レビューの受け取り待ちもない
 * - 渡した指摘の修正も、その後の再レビューも、待っていない(`FindingFixProgress.waitOf`)
 * 書き込みは、人の完了と同じ移し方(`WorkItemRepository.finish`)で、状態を確認待ちに決めて書く。状態が変わっていれば、書かない。
 * 履歴の担い手はファクトリーで、理由は `review_clean` である。人の完了(`confirmed`)と区別できる。
 * 読み直しから書き込みまで、await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 * 失敗しても、投稿も実行も失敗にしない。項目は確認待ちのまま残り、人が完了にできる。
 *
 * @param deps 作業項目と実行と PR の記録と投稿の記録の保存先、指摘の修正の待ち、設定、時刻の ports。
 *   `onError` は、例外の記録の出し先。保存先の例外の文には、行の値が入ることがあるので、名前だけを書く。
 * @returns 完了にする関数と、投稿が片づくのを待っているかを答える関数。
 */
export function createCleanReviewCompletion(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "finish">;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly pullRequests: Pick<PullRequestIntakeStore, "findByWorkItem">;
  readonly posts: Pick<ReviewPostStore, "listByWorkItem">;
  readonly findingFixes: Pick<FindingFixProgress, "waitOf">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly clock: Clock;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): CleanReviewCompletion {
  // 投稿の状態を除いた条件を満たすレビューの、最新の実行の ID。満たさなければ undefined。
  function cleanRunOf(workItemId: string): string | undefined {
    const item = deps.workItems.findById(workItemId);
    if (item === undefined) return undefined;
    const latest = latestImplementationRun(
      deps.runs.listByWorkItem(workItemId),
    );
    if (latest === undefined) return undefined;
    const judged = judgeConfirm({
      item,
      latestRun: latest,
      seenRunId: latest.id,
    });
    if (!judged.ok) return undefined;
    if (latest.reviewReport === null || !isCleanReport(latest.reviewReport)) {
      return undefined;
    }
    // 付け直しの再レビューも、受け取り待ちの再レビューも、この項目を待機中に戻す。完了にすると、始まらない。
    const target = deps.pullRequests.findByWorkItem(workItemId);
    if (
      target !== undefined &&
      (target.relabelKept || target.rereviewPending !== null)
    ) {
      return undefined;
    }
    const waiting = deps.findingFixes.waitOf({
      id: workItemId,
      status: item.status,
      runId: judged.runId,
    });
    return waiting === null ? judged.runId : undefined;
  }

  return {
    complete: (workItemId) => {
      try {
        const runId = cleanRunOf(workItemId);
        if (runId === undefined) return;
        const post = deps.posts.listByWorkItem(workItemId).get(runId)?.post;
        if (post?.state !== "posted") return;
        const finished = deps.workItems.finish(workItemId, "reported", "done", {
          at: deps.clock.now(),
          actor: "factory",
          reason: "review_clean",
          runId,
        });
        if (finished) {
          deps.log(
            `Finished the review item ${workItemId} by itself: the review found nothing`,
          );
        }
      } catch (error) {
        deps.onError(error);
      }
    },

    awaitsPost: (workItemId) => {
      try {
        const settings = deps.settings.get();
        if (!settings.pullRequestReview || !settings.pullRequestReviewPosting) {
          return false;
        }
        const runId = cleanRunOf(workItemId);
        if (runId === undefined) return false;
        const state = deps.posts.listByWorkItem(workItemId).get(runId)
          ?.post?.state;
        return UNSETTLED_POSTS.includes(state);
      } catch (error) {
        deps.onError(error);
        return false;
      }
    },
  };
}
