import { isOneOf } from "@/server/domain/is-one-of";
import { canRetryAfterFailure } from "@/server/domain/post-attempt";

const REVIEW_HIDE_STATES = ["hidden", "gone", "failed"] as const;

/**
 * 後のレビューに置き換わったレビューを、GitHub で隠した結果。
 *
 * - `hidden`: 隠した。あなたが GitHub で開き直しても、もう隠さない
 * - `gone`: レビューが、GitHub から消えていた
 * - `failed`: 隠せなかった。数回まで試し直す
 *
 * `pull_request_review_posts.hide_state` は CHECK を付けず、この値で決める。
 */
export type ReviewHideState = (typeof REVIEW_HIDE_STATES)[number];

/**
 * 値が `ReviewHideState` かを答える。DB の状態の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isReviewHideState(value: string): value is ReviewHideState {
  return isOneOf(REVIEW_HIDE_STATES, value);
}

/** レビューを隠した結果の記録。 */
export type ReviewHide = {
  readonly state: ReviewHideState;
  /** 隠せなかった回数。GitHub の回数の上限に当たった回は、記録しないので、含まない。 */
  readonly attempts: number;
  /** 結果を最後に書いた時刻。 */
  readonly updatedAt: Date;
};

/**
 * レビューを、いま隠してよいかを答える。
 *
 * まだ試していないか、隠せなかった記録が、待つ長さと回数の上限(`canRetryAfterFailure`)の中にあるときだけである。
 * 結果が分からなかったときも、試し直す。隠すのは、重ねても何も変わらないためである。
 *
 * @param hide 隠した結果の記録。なければ null。
 * @param now 今の時刻。
 */
export function isHideDue(hide: ReviewHide | null, now: Date): boolean {
  return (
    hide === null ||
    (hide.state === "failed" &&
      canRetryAfterFailure({ reason: null, ...hide }, now))
  );
}
