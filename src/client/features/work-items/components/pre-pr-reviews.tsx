import { useCallback, useId, useState } from "react";

import { PrePrReviewRow } from "@/client/features/work-items/components/pre-pr-review-view";
import {
  PRE_PR_REVIEW_LABEL,
  type PrePrReviewView,
} from "@/shared/pre-pr-review-text";

// 1件の記録の、開閉の状態を持つ。中身と、開いている指摘を、読む人が押して決める。
// 保存はしない。回の中身を畳むと、決め直す。
function PrePrReviewItem({
  review,
  showHead,
}: {
  review: PrePrReviewView;
  showHead: boolean;
}) {
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const [openFindings, setOpenFindings] = useState<ReadonlySet<number>>(
    new Set(),
  );
  const toggleFinding = useCallback((index: number) => {
    setOpenFindings((current) => {
      const next = new Set(current);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  }, []);
  return (
    <PrePrReviewRow
      review={review}
      showHead={showHead}
      bodyId={bodyId}
      open={open}
      onToggle={() => setOpen((current) => !current)}
      openFindings={openFindings}
      onToggleFinding={toggleFinding}
    />
  );
}

/**
 * 実行の回の中身に置く、PR 前のレビューの並び。記録した順に、1件ずつ、結果の1行を出す。
 *
 * 見た目は、`PrePrReviewRow` が決める。ここは、記録ごとの開閉の状態だけを持つ。
 * 同じ回に記録が2つ以上あるときは、行にレビューした先頭のコミットを添える。実行がコミットを直した後の、新しいコミットの記録と見分けるため。
 *
 * @param props `reviews` は、実行の PR 前のレビューの記録。1件以上。
 */
export function PrePrReviews({
  reviews,
}: {
  reviews: readonly PrePrReviewView[];
}) {
  return (
    <ul aria-label={PRE_PR_REVIEW_LABEL}>
      {reviews.map((review) => (
        <li key={review.headSha}>
          <PrePrReviewItem review={review} showHead={reviews.length > 1} />
        </li>
      ))}
    </ul>
  );
}
