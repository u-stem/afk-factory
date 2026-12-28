import { cancelUnstartedReviewItem } from "@/server/application/move-review-item-for-pull-request";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

export type CancelClosedPullRequestItems = () => Promise<void>;

/**
 * PR が閉じられた(マージされた場合を含む)、着手していないレビューのタスクを、中止にするユースケースを作る。
 *
 * PR から足したタスクのうち、着手していないもの(`PullRequestIntakeStore.listUnstartedItems`)の PR の状態を、まとめて読む。
 * 閉じられているか、マージされていれば、タスクを中止にする。履歴の理由は `pr_closed` で、ファクトリーが移したものとして残す。
 * 次の場合は、何も変えない。
 * - PR のレビューが切れている。GitHub にも問い合わせない
 * - 状態を読めなかった。ログに残し、次の回に試す。同じ文のログは、続けては出さない
 * - PR の状態が、開いているか、分からない(引けなかった)
 * - 実行を1つでも始めたタスク。保存先が、着手していないタスクだけを返す。確認待ち(`reported`)のタスクも、ここでは動かさない
 * 読んでいる間に、タスクが着手されたかもしれない。中止にする前に、着手していないタスクを読み直し、その中のタスクだけを中止にする。
 * 読み直しと中止の間に、await を挟まない。保存先は同期で、サーバーは1つのプロセスなので、その間に着手は入らない。
 * 中止にする移し方は、状態を `from` に決めて書く(`WorkItemRepository.finish`)。状態が変わっていれば、書かない。
 * PR には、何も書かない。
 * 一度中止にしたタスクは、利用者がやり直しても、同じ理由では、もう中止にしない(保存先が、履歴で見分ける)。
 * 1つのタスクの例外は、`onError` に渡し、次のタスクに進む。
 * ログには、固定の文と、PR の場所だけを書く。題と本文は書かない。
 *
 * @param deps 設定、PR の扱いの保存先、PR の状態を読む ports、タスクの保存先、時刻の ports、記録の出し先。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createCancelClosedPullRequestItems(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: Pick<PullRequestIntakeStore, "listUnstartedItems">;
  readonly github: Pick<GithubReviewPullRequests, "readPullRequestStates">;
  readonly workItems: Pick<WorkItemRepository, "finish">;
  readonly clock: Clock;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): CancelClosedPullRequestItems {
  const enabled = () => deps.settings.get().pullRequestReview;
  // 最後に出した、読めなかったことのログ。同じ文を、毎回の回で出さないため。メモリだけに持つ。
  let lastFailure: string | undefined;

  return async () => {
    if (!enabled()) return;
    const candidates = deps.store.listUnstartedItems();
    if (candidates.length === 0) return;
    const answer = await deps.github.readPullRequestStates(
      candidates.map((candidate) => candidate.pullRequestId),
    );
    if (!answer.ok) {
      const message = `Could not read the state of the pull requests of the waiting review items (${answer.failure})`;
      if (message !== lastFailure) deps.log(message);
      lastFailure = message;
      return;
    }
    lastFailure = undefined;
    // 待つ間に、設定が切れたかもしれない。切れていれば、何も変えない。
    if (!enabled()) return;
    // ここから先は、待たずに同期で進む。
    for (const item of deps.store.listUnstartedItems()) {
      const state = answer.value.get(item.pullRequestId);
      if (state !== "closed" && state !== "merged") continue;
      try {
        cancelUnstartedReviewItem(deps, item);
      } catch (error) {
        deps.onError(error);
      }
    }
  };
}
