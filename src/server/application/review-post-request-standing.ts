import type { PostableReview } from "@/server/application/ports/review-post-store";
import type { FactorySettings } from "@/server/domain/factory-settings";
import {
  type ReviewPostRequestStanding,
  reviewPostRequestStanding,
} from "@/server/domain/review-post";

/**
 * 人が「GitHub に投稿する」を頼めるかを、設定と、頼める候補のレビュー(`ReviewPostStore.findRequestable`)から決める。
 *
 * 頼みを受ける側(`createRequestReviewPost`)と、画面にボタンを出す側(`createListRuns`)が、同じ関数で決める。
 * ボタンが出るのに、受けると断る、という食い違いを作らないためである。
 * 候補がないか、「PR のレビュー」が切れていれば、頼めない。
 *
 * @param review 頼める候補のレビュー。なければ undefined。
 * @param settings 今の設定。
 */
export function requestStandingOf(
  review: Pick<PostableReview, "post" | "requestedAt"> | undefined,
  settings: Pick<
    FactorySettings,
    "pullRequestReview" | "pullRequestReviewPosting"
  >,
): ReviewPostRequestStanding {
  if (review === undefined || !settings.pullRequestReview) {
    return "unavailable";
  }
  return reviewPostRequestStanding({
    post: review.post,
    requested: review.requestedAt !== null,
    postingOn: settings.pullRequestReviewPosting,
  });
}
