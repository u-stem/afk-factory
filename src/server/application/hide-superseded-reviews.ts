import {
  awaitWriteSlot,
  type Next,
} from "@/server/application/github-write-round";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GithubReplies } from "@/server/application/ports/github-replies";
import type { SupersededReviewStore } from "@/server/application/ports/superseded-review-store";
import type { ResolveRound } from "@/server/application/resolve-settled-review-threads";
import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import { isHideDue } from "@/server/domain/review-hide";

/**
 * 1回分の、前のレビューを隠す関数。続け方を返す。
 *
 * - `go`: 回を続ける。隠せなかったことは、回を止めない
 * - `backoff`: 回数の上限に当たったので、回を終える
 * - `full`: 書く数の上限に達したので、残りは次の回に回す
 */
export type HideSupersededReviews = (
  round: ResolveRound,
) => Promise<Exclude<Next, "later">>;

/**
 * 同じ PR に新しいレビューを送った後に、ファクトリーの前のレビューの本文を、GitHub で隠すユースケースを作る。
 *
 * 会話に古い総評が並ぶと、今の結論がどれか分からなくなるためである。隠したレビューは、消えず、GitHub の画面で開ける。
 * 隠すのは、レビューの本文だけである。行のコメントとスレッドは、隠れない(本物の GitHub で確かめた)。未解決の指摘は、見えたまま残る。
 * 対象は、ファクトリーが書いたと記録したレビューだけである(`SupersededReviewStore.listSuperseded`)。GitHub の本文を読んで決めないので、人のレビューには触れない。
 * 新しいレビューが下書きの間は、隠さない。あなたが送ったと読み戻した後に、隠す。
 * 一度隠したら、記録を残し、もう隠さない。あなたが開き直したものを、隠し直さないため。
 * 「PR のレビュー」が切れている間は、何もしない。「レビューの投稿」が切れている間は、投稿を頼んだレビューの前のものだけを扱う。
 *
 * 隠せなかったときは、間を空けて、数回まで試し直す(`isHideDue`)。失敗は、レビューの投稿の結果も、回も、止めない。
 * ログには、固定の文と、PR の場所と、区分だけを書く。
 *
 * @param deps 設定、前のレビューの保存先、隠す ports、時刻と待ちの ports。
 *   `log` は、英語の1行を渡す。
 * @returns 1回分を流す関数。回の値(`ResolveRound`)を渡す。書いた数は、ほかの段と合わせて数える。
 */
export function createHideSupersededReviews(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly store: SupersededReviewStore;
  readonly replies: Pick<GithubReplies, "hideReview">;
  readonly clock: Clock;
  /** 続けて書く2つの間の待ち。ミリ秒を渡す。 */
  readonly pause: (ms: number) => Promise<void>;
  readonly log: (message: string) => void;
}): HideSupersededReviews {
  return async (round) => {
    const now = deps.clock.now();
    const due = deps.store
      .listSuperseded(now.getTime() - POST_WINDOW_MS, (postId) => {
        deps.log(
          `Left out the review post ${postId} from hiding: a stored row is not valid`,
        );
      })
      .filter(
        (review) =>
          (!round.onlyRequested || review.requested) &&
          isHideDue(review.hide, now),
      );
    for (const review of due) {
      const full = await awaitWriteSlot(round, deps.pause);
      if (full !== undefined) return full;
      // 待つ間に、設定が切れたかもしれない。
      if (!deps.settings.get().pullRequestReview) return "go";
      round.writes += 1;
      const where = `${review.repository}#${review.number}`;
      const answer = await deps.replies.hideReview({
        reviewId: review.reviewNodeId,
      });
      const at = deps.clock.now();
      if (answer.ok) {
        deps.store.recordHide(review.postId, "hidden", at);
        deps.log(`Hid a previous review on ${where}`);
        continue;
      }
      if (answer.outcome === "gone") {
        deps.store.recordHide(review.postId, "gone", at);
        deps.log(`Could not find a previous review to hide on ${where}`);
        continue;
      }
      if (answer.outcome === "rate_limited") {
        deps.log(
          `Stopped posting to GitHub for a while: a rate limit on hiding a previous review on ${where}`,
        );
        return "backoff";
      }
      deps.store.recordHide(review.postId, "failed", at);
      deps.log(
        `Could not hide a previous review on ${where}: ${answer.outcome}`,
      );
    }
    return "go";
  };
}
