import { useMemo } from "react";

import { ReviewPostButton } from "@/client/features/work-items/components/review-post-button";
import { ReviewResultView } from "@/client/features/work-items/components/review-result-view";
import type { ReviewReport, Run } from "@/shared/api-types";

/**
 * 「レビュー結果」のタブの本文と、その持ち物。「GitHub に投稿する」のボタンを持つ。
 *
 * 見た目は、`ReviewResultView` が決める。ここは、投稿のボタンだけを持つ。
 * ボタンは、サーバーが頼めると言ったとき(`reviewPost.requestable`)だけ出す。
 *
 * @param props `itemId` は項目の ID。`runId` は、見せる結果の実行の ID。
 */
export function ReviewResult({
  itemId,
  runId,
  report,
  reviewPost,
  findingFixes,
}: {
  itemId: string;
  runId: string;
  report: ReviewReport;
  reviewPost: Run["reviewPost"];
  findingFixes: Run["findingFixes"];
}) {
  const requestable = reviewPost?.requestable === true;
  // 描き直しで、同じ要素を渡す。`ReviewResultView` は、中身が同じ間は描き直さない。
  const postAction = useMemo(
    () =>
      requestable ? <ReviewPostButton itemId={itemId} runId={runId} /> : null,
    [requestable, itemId, runId],
  );
  return (
    <ReviewResultView
      report={report}
      reviewPost={reviewPost}
      findingFixes={findingFixes}
      postAction={postAction}
    />
  );
}
