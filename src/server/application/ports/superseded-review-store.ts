import type { ReviewHide, ReviewHideState } from "@/server/domain/review-hide";

/** 隠す対象の、前のレビュー1件。 */
export type SupersededReview = {
  /** 前のレビューの、投稿の記録の ID。 */
  readonly postId: string;
  /** 前のレビューの ID(GraphQL のノードの ID)。 */
  readonly reviewNodeId: string;
  /** PR のあるリポジトリの、GitHub が返した正式な表記(`owner/name`)と番号。ログに使う。 */
  readonly repository: string;
  readonly number: number;
  /** 後のレビューのどれかが、人が「GitHub に投稿する」を頼んだものか。「レビューの投稿」が切れている間は、これだけを扱う。 */
  readonly requested: boolean;
  /** 隠した結果の記録。まだ試していなければ null。 */
  readonly hide: ReviewHide | null;
};

/**
 * 後のレビューに置き換わった、ファクトリーの前のレビューと、それを隠した結果の記録の保存先。
 *
 * 隠すのは、重ねても何も変わらないので、結果を書く前にサーバーが止まっても、次の回に試し直してよい。
 */
export interface SupersededReviewStore {
  /**
   * 隠す対象の、前のレビューを返す。
   *
   * 次をすべて満たす投稿だけを返す。
   * - GitHub に送った状態(`posted`)で、レビューの ID が分かっている
   * - 同じ PR に、後から足したレビューがあり、`sinceMs` 以降に送った状態になっている。未送信の下書きは、あなたが送ったと読み戻すまで、数えない
   * - 後のレビューの作業項目が消されておらず、PR のリポジトリが、生きているプロダクトに登録されている
   * - 隠した結果の記録がないか、隠せなかった(`failed`)記録である。試し直してよいかは、呼ぶ側が決める(`isHideDue`)
   *
   * 並びは、前のレビューを足した古い順にする。
   *
   * @param sinceMs この時刻(UTC のミリ秒)以降に送ったレビューだけを、後のレビューとして数える。
   * @param onInvalid 隠した結果の値が正しくないために外した、投稿の記録の ID を受け取る関数。
   */
  listSuperseded(
    sinceMs: number,
    onInvalid: (postId: string) => void,
  ): readonly SupersededReview[];

  /**
   * 隠した結果を書く。回数は、隠せなかった(`failed`)ときだけ、1 足す。
   *
   * 記録がないか、隠せなかった記録のときだけ書く。ほかの記録は、書き換えない。
   *
   * @param postId 前のレビューの、投稿の記録の ID。
   * @param state 結果。
   * @param at 今の時刻。
   */
  recordHide(postId: string, state: ReviewHideState, at: Date): void;
}
