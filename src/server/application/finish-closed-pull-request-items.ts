import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

export type FinishClosedPullRequestItems = () => Promise<void>;

/**
 * PR がマージされたか閉じられた、結果が出たレビューの項目を、完了にするユースケースを作る。
 *
 * 結果が出た、PR から足したレビューの項目(`PullRequestIntakeStore.listReportedItems`)の PR の状態を、まとめて読む。確認待ちの項目と、再レビューを待っている項目である。
 * 再レビューを待っている項目も、完了にする。着手の準備が、閉じた PR を見つけて中止にするのを待たない。最後の結果が、完了にした項目で読めるため。
 * マージされていれば `pr_merged`、マージされずに閉じられていれば `pr_closed` を履歴の理由にして、項目を完了にする。ファクトリーが移したものとして残す。
 * 閉じた PR には、もう再レビューもできず、人が確かめることも残らないため。結果は、完了にした項目の画面で、そのまま読める。
 * 次の場合は、何も変えない。
 * - PR のレビューが切れている。GitHub にも問い合わせない
 * - 状態を読めなかった。ログに残し、次の回に試す。同じ文のログは、続けては出さない
 * - PR の状態が、開いているか、分からない(引けなかった)
 * 読んでいる間に、項目が動いたかもしれない。完了にする移し方は、読んだときの状態を元の状態に決めて書く(`WorkItemRepository.finish`)。状態が変わっていれば、書かない。
 * PR には、何も書かない。ログには、固定の文と、PR の場所だけを書く。題と本文は書かない。
 * 1つの項目の例外は、`onError` に渡し、次の項目に進む。
 *
 * @param deps 設定、PR の扱いの保存先、PR の状態を読む ports、作業項目の保存先、時刻の ports、記録の出し先。
 * @returns 1回分を流す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createFinishClosedPullRequestItems(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: Pick<PullRequestIntakeStore, "listReportedItems">;
  readonly github: Pick<GithubReviewPullRequests, "readPullRequestStates">;
  readonly workItems: Pick<WorkItemRepository, "finish">;
  readonly clock: Clock;
  readonly log: (message: string) => void;
  readonly onError: (error: unknown) => void;
}): FinishClosedPullRequestItems {
  const enabled = () => deps.settings.get().pullRequestReview;
  // 最後に出した、読めなかったことのログ。同じ文を、毎回の回で出さないため。メモリだけに持つ。
  let lastFailure: string | undefined;

  return async () => {
    if (!enabled()) return;
    const candidates = deps.store.listReportedItems();
    if (candidates.length === 0) return;
    const answer = await deps.github.readPullRequestStates(
      candidates.map((candidate) => candidate.pullRequestId),
    );
    if (!answer.ok) {
      const message = `Could not read the state of the pull requests of the reported review items (${answer.failure})`;
      if (message !== lastFailure) deps.log(message);
      lastFailure = message;
      return;
    }
    lastFailure = undefined;
    // 待つ間に、設定が切れたかもしれない。切れていれば、何も変えない。
    if (!enabled()) return;
    // ここから先は、待たずに同期で進む。
    for (const item of candidates) {
      const state = answer.value.get(item.pullRequestId);
      if (state !== "closed" && state !== "merged") continue;
      try {
        const finished = deps.workItems.finish(
          item.workItemId,
          item.status,
          "done",
          {
            at: deps.clock.now(),
            actor: "factory",
            reason: state === "merged" ? "pr_merged" : "pr_closed",
            runId: null,
          },
        );
        if (finished) {
          deps.log(
            `Finished the review item of the pull request ${item.repository}#${item.number}: the pull request is ${state}`,
          );
        }
      } catch (error) {
        deps.onError(error);
      }
    }
  };
}
