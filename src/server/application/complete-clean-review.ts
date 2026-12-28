import type { FindingFixProgress } from "@/server/application/finding-fix-progress";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type { ReviewPostStore } from "@/server/application/ports/review-post-store";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { judgeConfirm } from "@/server/domain/investigation";
import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import { hasNoFindings } from "@/server/domain/pull-request-review";
import {
  type ReviewPostState,
  reviewPostWindowStart,
} from "@/server/domain/review-post";
import { latestImplementationRun } from "@/server/domain/run";
import { flowOf } from "@/server/domain/work-item";

/** 指摘がなかったレビューのタスクを、ファクトリーが完了にする関数と、それを待っているかを答える関数の組。 */
export type CleanReviewCompletion = {
  /**
   * 確認待ちのレビューのタスクが、何も見つけず、GitHub に書き終えていれば、完了にする。
   *
   * 条件を満たさなければ、何もしない。完了にしたタスクに呼んでも、何もしない。投げない。
   *
   * @param workItemId レビューのタスクの ID。
   */
  readonly complete: (workItemId: string) => void;
  /**
   * 確認待ちのレビューのタスクが、何も見つけておらず、GitHub への投稿が片づくのを待っているかを答える。
   *
   * 投稿が片づけば、`complete` が完了にするので、人の出番ではない。投稿が決まった形で終わらなければ(止めた、下書き、失敗など)、人の出番になる。
   * 「PR のレビュー」か「レビューの投稿」が切れていれば、投稿は来ないので、待っていない。
   * レビューが終わってから、投稿する期間(`POST_WINDOW_MS`)を過ぎていれば、待っていない。記録がないことも、書き込みの途中も、結果が分からないことも、期間を過ぎれば、片づかないものとして人の出番にする。
   * 確かめるのをやめた投稿(`unknown_expired`)は、期間の中でも、待っていない。
   * 書く直前に先頭が動いた投稿と、動いたか分からない投稿は、完了にならないので、待っていない。
   *
   * @param workItemId レビューのタスクの ID。
   * @returns 待っていれば true。読めなかったときは false。
   */
  readonly awaitsPost: (workItemId: string) => boolean;
  /**
   * `awaitsPost` のうち、投稿が片づいていないことだけを答える。再レビューと指摘の修正を待っているかは、見ない。
   *
   * ラベルの付け直しが残るレビューも、投稿が片づくまでは待っている。その PR を、投稿の前に、確かめられるとしないためと、人の出番から外すために使う。
   * 記録の値が正しくないときの例外は、受けない。呼ぶ側(`PullRequestWaits`)が受ける。「待っていない」に変えると、続く材料で、読めないタスクを別の待ちと言いうるため。
   *
   * @param workItemId レビューのタスクの ID。
   * @param runs タスクの実行。新しい順。長い報告を含むので、呼ぶ側が読んだものを使い、読み直さない。
   * @returns 投稿が片づくのを待っていれば true。
   */
  readonly postPending: (workItemId: string, runs: readonly Run[]) => boolean;
};

// 投稿が、まだ片づいていないだけの状態。ここから先は、次の回までに、投稿が決まる。
// 書き込みの途中と、結果が分からない(確かめるのをやめたもの(`unknown_expired`)を除く)。記録がないことも、片づいていない。
const UNSETTLED_POSTS: readonly ReviewPostState[] = ["posting", "unknown"];

/**
 * 指摘がなかったレビューのタスクを、ファクトリーが完了にするユースケースを作る。
 *
 * 次をすべて満たすときだけ、確認待ちから完了へ移す。
 * - 人が「完了にする」を押せるタスクと実行である(`judgeConfirm`)。最新の実行が成功で、報告を持ち、確認待ちである
 * - 報告が、最後まで終えた決まった形で、省いたものがなく、指摘がない(`hasNoFindings`)。確かめていないこと(`unverified`)が残っていても、完了にする
 * - レビューが GitHub に書き終えている(投稿の状態が `posted`)。下書き、止めた、投稿しなかった、失敗は含まない
 * - 書く直前に、PR の先頭が、レビューした版から動いていない(`ReviewPost.headMoved` が false)。動いた先頭は、誰もレビューしておらず、完了は戻せないため。分からない投稿(null)は、完了にしない
 * - ラベルの付け直しも、再レビューの受け取り待ちもない
 * - 渡した指摘の修正も、その後の再レビューも、待っていない(`FindingFixProgress.waitOf`)。最新の実行の指摘の渡しだけを見る
 * 書き込みは、人の完了と同じ移し方(`WorkItemRepository.finish`)で、状態を確認待ちに決めて書く。状態が変わっていれば、書かない。
 * 履歴の担い手はファクトリーで、理由は `review_clean` である。人の完了(`confirmed`)と区別できる。
 * 読み直しから書き込みまで、await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 * 失敗しても、投稿も実行も失敗にしない。タスクは確認待ちのまま残り、人が完了にできる。
 *
 * @param deps タスクと実行と PR の記録と投稿の記録の保存先、指摘の修正の待ち、設定、時刻の ports。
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
  // 軽い条件を満たすレビューの、最新の実行。満たさなければ undefined。
  // 設定、投稿、付け直し、指摘の修正の待ちを読む前に、レビューのタスクで、報告に指摘がないかを確かめる。
  // `runs` は、呼ぶ側が読んだ実行。省くと、要るときに読む。
  function findingFreeRunOf(workItemId: string, runs?: readonly Run[]) {
    const item = deps.workItems.findById(workItemId);
    if (item === undefined || flowOf(item.kind) !== "review") return undefined;
    const latest = latestImplementationRun(
      runs ?? deps.runs.listByWorkItem(workItemId),
    );
    if (latest === undefined) return undefined;
    const judged = judgeConfirm({
      item,
      latestRun: latest,
      // レビューのタスクは、マージの後の CI を待たない。
      postMergeProblem: null,
      seenRunId: latest.id,
    });
    if (!judged.ok) return undefined;
    if (latest.reviewReport === null || !hasNoFindings(latest.reviewReport)) {
      return undefined;
    }
    return { item, runId: judged.runId, finishedAt: latest.finishedAt };
  }

  // 重い条件。再レビューが待っていないか、指摘の修正が待っていないか。最後に読む。
  function isWaitedOn(
    workItemId: string,
    findingFree: NonNullable<ReturnType<typeof findingFreeRunOf>>,
  ): boolean {
    // 付け直しの再レビューも、受け取り待ちの再レビューも、このタスクを着手待ちに戻す。完了にすると、始まらない。
    const target = deps.pullRequests.findByWorkItem(workItemId);
    if (
      target !== undefined &&
      (target.relabelKept || target.rereviewPending !== null)
    ) {
      return true;
    }
    // 見るのは、最新の実行の指摘の渡しだけである。
    return (
      deps.findingFixes.waitOf({
        id: workItemId,
        status: findingFree.item.status,
        runId: findingFree.runId,
      }) !== null
    );
  }

  // 投稿が片づくのを待つ、指摘のないレビューの最新の実行。待っていなければ undefined。
  function postPendingRunOf(workItemId: string, runs?: readonly Run[]) {
    const findingFree = findingFreeRunOf(workItemId, runs);
    if (findingFree === undefined || findingFree.finishedAt === null) {
      return undefined;
    }
    const settings = deps.settings.get();
    if (!settings.pullRequestReview || !settings.pullRequestReviewPosting) {
      return undefined;
    }
    // 投稿する期間(`reviewPostWindowStart`)を過ぎれば、投稿は来ない。人が頼んだ時刻は、読まない。期間を短く数える側に倒す。
    const waited =
      deps.clock.now().getTime() -
      reviewPostWindowStart(findingFree.finishedAt, null).getTime();
    if (waited >= POST_WINDOW_MS) return undefined;
    const post = deps.posts
      .listByWorkItem(workItemId)
      .get(findingFree.runId)?.post;
    // 確かめるのをやめた投稿と、先頭が動いたか分からない投稿は、完了にならない。
    if (
      post !== null &&
      post !== undefined &&
      (!UNSETTLED_POSTS.includes(post.state) ||
        post.reason === "unknown_expired" ||
        post.headMoved !== false)
    ) {
      return undefined;
    }
    return findingFree;
  }

  // 読めなかったときは、待っていないとして、人の出番に残す。
  function safely(read: () => boolean): boolean {
    try {
      return read();
    } catch (error) {
      deps.onError(error);
      return false;
    }
  }

  return {
    complete: (workItemId) => {
      try {
        const findingFree = findingFreeRunOf(workItemId);
        if (findingFree === undefined) return;
        const post = deps.posts
          .listByWorkItem(workItemId)
          .get(findingFree.runId)?.post;
        // 書く直前に、先頭が動いていた投稿は、動いた先頭を、誰もレビューしていない。分からない投稿も、完了にしない。
        if (post?.state !== "posted" || post.headMoved !== false) return;
        if (isWaitedOn(workItemId, findingFree)) return;
        const finished = deps.workItems.finish(workItemId, "reported", "done", {
          at: deps.clock.now(),
          actor: "factory",
          reason: "review_clean",
          runId: findingFree.runId,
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

    awaitsPost: (workItemId) =>
      safely(() => {
        const findingFree = postPendingRunOf(workItemId);
        return (
          findingFree !== undefined && !isWaitedOn(workItemId, findingFree)
        );
      }),
    postPending: (workItemId, runs) =>
      postPendingRunOf(workItemId, runs) !== undefined,
  };
}
