import {
  cancelUnstartedReviewItem,
  finishReportedReviewItem,
} from "@/server/application/move-review-item-for-pull-request";
import type { Clock } from "@/server/application/ports/clock";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { PullRequestReviewItems } from "@/server/application/resolve-review-origin";

/** 元のタスクの PR が終わったことを、その PR のレビューのタスクに伝える関数。投げない。 */
export type FinishReviewItemsOfPullRequest = (
  run: Pick<Run, "workItemId" | "repository" | "repositoryId" | "prNumber">,
  state: "closed" | "merged",
) => void;

/**
 * ファクトリーが作った PR が閉じられたか、マージされたとき、その PR のレビューのタスクを終わらせるユースケースを作る。
 *
 * 元のタスクが PR の終わりを取り込んだ(同期の取り込み、「中止」、「やり直す」)直後に呼ぶ。
 * 5分ごとの見張りの回(`createCancelClosedPullRequestItems`、`createFinishClosedPullRequestItems`)を待たずに、同じタスクを、同じ移し方で終わらせる。
 * 待つ間、元のタスクの画面の「レビュー」の行が、閉じた PR のレビューを確認待ちと言い続け、人の確認の列にも残るため。
 * 保存した記録だけで決める。GitHub は呼ばない。リポジトリの ID で結びを確かめられないときは、何も動かさず、見張りの回に任せる。PR の設定(`pullRequestReview`)も見ない。見張りの回が GitHub に問い合わせるのを止めるための設定だからである。
 * 対象は、見張りの回が終わらせるタスクのうち、元のタスクの PR のレビューのタスクだけである(`reviewItemsOf`)。
 * - 着手していないタスクは、中止にする(理由は `pr_closed`)
 * - 結果が出たタスク(確認待ちと、再レビューを待っているタスク)は、完了にする(マージされていれば `pr_merged`、閉じられていれば `pr_closed`)
 * - 進行中、一時停止、入力待ち、失敗、中止、完了、削除の印のあるタスクは、動かさない。進行中の実行は、準備のときに PR の終わりを見つける
 * 移し方は、読んだときの状態を元の状態に決めて書く(`WorkItemRepository.finish`)。状態が変わっていれば、書かない。
 * 見張りの回が先に終わらせたタスクは、一覧に出ないので、動かさない。後に来た回も、終わったタスクを拾わないので、履歴も通知も、二度は増えない。
 * PR を閉じてやり直したタスクの、閉じた PR のレビューのタスクも、同じく終わらせる。新しい PR とは結ばない。
 * 元のタスクの移り変わりは、終わらせられなくても戻さない。このユースケースは例外を投げず、失敗は `onError` に渡して、次のタスクに進む。
 * 見張りの回が、次の回に拾い直す。
 *
 * @param deps タスクの保存先、PR の扱いの保存先、レビューのタスクを引く関数、時刻の ports、記録の出し先。
 * @returns 元のタスクの PR を渡すと、レビューのタスクを同期で終わらせる関数。待たない。
 */
export function createFinishReviewItemsOfPullRequest(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "finish">;
  readonly pullRequests: Pick<
    PullRequestIntakeStore,
    "listUnstartedItems" | "listReportedItems"
  >;
  readonly reviews: PullRequestReviewItems;
  readonly clock: Clock;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): FinishReviewItemsOfPullRequest {
  return (run, state) => {
    try {
      const { prNumber } = run;
      if (prNumber === null) return;
      const origin = deps.workItems.findById(run.workItemId);
      if (origin === undefined) return;
      const found = deps.reviews.reviewItemsOf(origin, {
        repository: run.repository,
        repositoryId: run.repositoryId,
        prNumber,
      });
      // ID で確かめられない結びは、作り直したリポジトリのタスクを含みうる。タスクを動かさず、見張りの回に任せる。
      if (!found.verified) return;
      const reviewIds = new Set(found.items.map((review) => review.id));
      if (reviewIds.size === 0) return;
      for (const item of deps.pullRequests.listUnstartedItems()) {
        if (!reviewIds.has(item.workItemId)) continue;
        try {
          cancelUnstartedReviewItem(deps, item);
        } catch (error) {
          deps.onError(error);
        }
      }
      for (const item of deps.pullRequests.listReportedItems()) {
        if (!reviewIds.has(item.workItemId)) continue;
        try {
          finishReportedReviewItem(deps, item, state);
        } catch (error) {
          deps.onError(error);
        }
      }
    } catch (error) {
      deps.onError(error);
    }
  };
}
