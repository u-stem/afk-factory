import type { Clock } from "@/server/application/ports/clock";
import type {
  ReportedReviewItem,
  UnstartedReviewItem,
} from "@/server/application/ports/pull-request-intake-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

type MoveDeps = {
  readonly workItems: Pick<WorkItemRepository, "finish">;
  readonly clock: Clock;
  readonly log: (message: string) => void;
};

/**
 * PR が閉じられたか、マージされた、着手していないレビューのタスクを、中止にする。
 *
 * PR の見張りの回(`createCancelClosedPullRequestItems`)と、元のタスクが PR の終わりを取り込んだとき(`createFinishReviewItemsOfPullRequest`)が、同じ移し方を使う。
 * 状態を `item.status` に決めて書く。状態が変わっていれば、書かない。
 * 履歴の理由は `pr_closed` で、ファクトリーが移したものとして残す。マージされていても、同じ理由である。
 *
 * @param deps タスクの保存先、時刻の ports、記録の出し先。
 * @param item 中止にするタスク。
 * @returns 中止にしたら true。タスクが動いていて書かなかったら false。
 */
export function cancelUnstartedReviewItem(
  deps: MoveDeps,
  item: UnstartedReviewItem,
): boolean {
  const canceled = deps.workItems.finish(
    item.workItemId,
    item.status,
    "canceled",
    {
      at: deps.clock.now(),
      actor: "factory",
      reason: "pr_closed",
      runId: null,
    },
  );
  if (canceled) {
    deps.log(
      `Canceled the review item of the pull request ${item.repository}#${item.number}: the pull request is closed`,
    );
  }
  return canceled;
}

/**
 * PR が閉じられたか、マージされた、結果が出たレビューのタスクを、完了にする。
 *
 * 見張りの回(`createFinishClosedPullRequestItems`)と、元のタスクが PR の終わりを取り込んだとき(`createFinishReviewItemsOfPullRequest`)が、同じ移し方を使う。
 * 状態を `item.status` に決めて書く。状態が変わっていれば、書かない。
 * 履歴の理由は、マージされていれば `pr_merged`、閉じられていれば `pr_closed` で、ファクトリーが移したものとして残す。
 *
 * @param deps タスクの保存先、時刻の ports、記録の出し先。
 * @param item 完了にするタスク。
 * @param state PR の状態。
 * @returns 完了にしたら true。タスクが動いていて書かなかったら false。
 */
export function finishReportedReviewItem(
  deps: MoveDeps,
  item: ReportedReviewItem,
  state: "closed" | "merged",
): boolean {
  const finished = deps.workItems.finish(item.workItemId, item.status, "done", {
    at: deps.clock.now(),
    actor: "factory",
    reason: state === "merged" ? "pr_merged" : "pr_closed",
    runId: null,
  });
  if (finished) {
    deps.log(
      `Finished the review item of the pull request ${item.repository}#${item.number}: the pull request is ${state}`,
    );
  }
  return finished;
}
