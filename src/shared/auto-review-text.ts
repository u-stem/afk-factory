/**
 * PR 後のレビューを自動で頼んだことの、読むだけの形。API の実行の `autoReview` である。
 *
 * 端末では洗った値(`Safe`)を、画面では洗わない値を受けるので、読むだけの形で受ける。
 */
export type AutoReviewView = {
  readonly reasons: readonly {
    /** 理由の短い名前(「注意が必要な変更」「大きい変更」)。サーバーが鍵から決める。 */
    readonly reason: string;
  }[];
};

/**
 * PR 後のレビューを自動で頼んだことを、1行にする。`afktory show` が使う。
 *
 * @param autoReview API の実行の `autoReview`。
 * @returns 「PR 後のレビューを自動で依頼（注意が必要な変更、大きい変更）」の形の文。
 */
export function autoReviewLine(autoReview: AutoReviewView): string {
  const reasons = autoReview.reasons.map((reason) => reason.reason).join("、");
  return `PR 後のレビューを自動で依頼（${reasons}）`;
}
