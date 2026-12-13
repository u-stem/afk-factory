import { useCallback, useMemo, useState } from "react";

import { ReviewPostButton } from "@/client/features/work-items/components/review-post-button";
import { ReviewResultView } from "@/client/features/work-items/components/review-result-view";
import type { ReviewReport, Run } from "@/shared/api-types";

/**
 * 「レビュー結果」のタブの本文と、その持ち物。開いている指摘と、「GitHub に投稿する」のボタンを持つ。
 *
 * 見た目は、`ReviewResultView` が決める。ここは、縮めた一覧で開いている指摘の状態と、投稿のボタンだけを持つ。
 * 開いている状態は、保存しない。見せる実行が替わるときは、呼ぶ側が `key` を替えて、閉じた状態に戻す。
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
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const toggle = useCallback((index: number) => {
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  }, []);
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
      openFindings={open}
      onToggleFinding={toggle}
      postAction={postAction}
    />
  );
}
