import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubReviewPullRequests } from "@/server/application/ports/github-review-pull-requests";
import type {
  PostableReview,
  ReviewPostStore,
} from "@/server/application/ports/review-post-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { requestStandingOf } from "@/server/application/review-post-request-standing";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import { judgeRequestedPost } from "@/server/domain/review-post";

/**
 * 「GitHub に投稿する」を断った理由。
 *
 * - `not_found`: タスクがない
 * - `not_postable`: 今は頼めない。レビューのタスクでない、確認待ちでない、「PR のレビュー」が切れている、報告を持つ最新の実行がない、すでに投稿を試した記録がある
 * - `run_changed`: 人が読んだ結果の実行が、最新の実行と違う
 * - `pull_request_not_open`: PR が閉じられたか、マージされたか、GitHub が返さない
 * - `head_moved`: PR の先頭が、レビューした版から動いた
 * - `read_failed`: GitHub で PR を読めなかった。何も変えていない
 * - `conflict`: PR を読んでいる間に、タスクか投稿の記録が動いた
 */
type RequestReviewPostResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        | "not_found"
        | "not_postable"
        | "run_changed"
        | "pull_request_not_open"
        | "head_moved"
        | "read_failed"
        | "conflict";
    };

export type RequestReviewPost = (
  id: string,
  input: {
    readonly runId: string;
    /** 頼んだ入口。頼んだ印と一緒に残す。 */
    readonly entry: DecisionEntry;
  },
) => Promise<RequestReviewPostResult>;

/**
 * 投稿していないレビューを、人が「GitHub に投稿する」で、または任せたエージェントが、あとから投稿するよう頼むユースケースを作る。
 *
 * 書くのは、このユースケースではない。頼んだ印を書く(`ReviewPostStore.requestPost`)だけで、書くのは、見張りの投稿の段(`createPostPullRequestReviews`)である。
 * 書く関所は、ふつうの投稿と同じである。投稿の実装は、1つしかない。
 * 人が押したこと(か、書き込みを任せたエージェントが頼んだこと)が、この1件の同意なので、「レビューの投稿」が切れていても頼める。「PR のレビュー」が切れていれば、頼めない。
 *
 * 次をすべて確かめる。外れたら、何も書かない。
 * 1. タスクが確認待ちのレビューで、「PR のレビュー」が入っている
 * 2. 頼む側が読んだ実行(`runId`)が、報告を持つ最新の実行である。やり直した後の新しい結果を、読まずに投稿しない
 * 3. 投稿の記録がないか、頼めば投稿できる理由で投稿しなかった記録である(`reviewPostRequestStanding`)。すでに頼んであれば、何も書かずに成功する。押し直しや、重なった呼び出しで、2回書かないため
 * 4. PR が開いていて、先頭がレビューした版のままである(`judgeRequestedPost`)。動いていれば、報告は古い版についての文なので、書かない。「やり直す」でレビューをもう一度行う
 * PR を読んだ後に、1から3をもう一度確かめる。読んでいる間に、タスクか投稿の記録が動いたかもしれないためである。この確かめから書き込みまで、await を挟まない。
 * 見張りは、書く直前に、PR をもう一度読んで、同じことを確かめる。
 *
 * @param deps 設定、タスクと投稿の記録の保存先、GitHub から PR を読む ports、時刻。`onRequested` は、頼んだ後に呼ぶ。見張りの回を、次の間隔を待たずに流すため。
 * @returns 頼みを受けたら成功を返す関数。GitHub に問い合わせるので、数秒かかることがある。
 */
export function createRequestReviewPost(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly store: Pick<ReviewPostStore, "findRequestable" | "requestPost">;
  readonly github: Pick<GithubReviewPullRequests, "readPullRequest">;
  readonly clock: Clock;
  readonly onRequested: () => void;
}): RequestReviewPost {
  // 記録だけで決める確かめ。頼んでよければ、頼む先のレビューを返す。`already` は、もう頼んである。
  function check(
    id: string,
    runId: string,
  ):
    | { readonly kind: "ok"; readonly review: PostableReview }
    | { readonly kind: "already" }
    | {
        readonly kind: "refused";
        readonly reason: "not_found" | "not_postable" | "run_changed";
      } {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { kind: "refused", reason: "not_found" };
    const review = deps.store.findRequestable(id);
    // 画面がボタンを出す決め(`requestStandingOf`)と同じ関数で決める。
    const standing = requestStandingOf(review, deps.settings.get());
    if (
      review === undefined ||
      item.kind !== "review" ||
      item.status !== "reported"
    ) {
      return { kind: "refused", reason: "not_postable" };
    }
    if (review.runId !== runId) {
      return { kind: "refused", reason: "run_changed" };
    }
    if (standing === "unavailable") {
      return { kind: "refused", reason: "not_postable" };
    }
    if (standing === "requested") return { kind: "already" };
    return { kind: "ok", review };
  }

  return async (id, input) => {
    const first = check(id, input.runId);
    if (first.kind === "refused") return { ok: false, reason: first.reason };
    if (first.kind === "already") return { ok: true };
    const answer = await deps.github.readPullRequest(
      first.review.pullRequestId,
    );
    if (!answer.ok) return { ok: false, reason: "read_failed" };
    const refused =
      answer.value === null
        ? "pull_request_closed"
        : judgeRequestedPost(answer.value, first.review.headSha);
    if (refused === "head_moved") return { ok: false, reason: "head_moved" };
    if (refused !== null) return { ok: false, reason: "pull_request_not_open" };
    // ここから書き込みまで、await を挟まない。
    const again = check(id, input.runId);
    if (again.kind === "refused") return { ok: false, reason: again.reason };
    if (again.kind === "already") return { ok: true };
    const written = deps.store.requestPost(
      again.review.reviewId,
      deps.clock.now(),
      input.entry,
    );
    if (written === "not_requestable") return { ok: false, reason: "conflict" };
    if (written === "requested") deps.onRequested();
    return { ok: true };
  };
}
