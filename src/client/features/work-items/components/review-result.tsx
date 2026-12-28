import { useCallback, useMemo, useState } from "react";

import { ReviewPostButton } from "@/client/features/work-items/components/review-post-button";
import { ReviewResultView } from "@/client/features/work-items/components/review-result-view";
import type { ReviewReport, Run } from "@/shared/api-types";
import { reviewIsOnGithub } from "@/shared/review-post-text";

/**
 * 「レビュー結果」のタブの本文と、その持ち物。開いている指摘と、「GitHub に投稿する」のボタンを持つ。
 *
 * 見た目は、`ReviewResultView` が決める。ここは、縮めた一覧で開いている指摘の状態と、投稿のボタンだけを持つ。
 * 縮めるかは、タブを開いたときの投稿の状態で決め、その実行を見ている間は替えない。
 * 開いている間に、投稿が済んで状態が替わっても、読んでいる並びを、読む人の下で組み替えないためである。
 * 次の読み直しまでは、すべてを出した並びのまま、投稿の行の文とリンクだけが替わる。
 * 開いている状態と、縮めるかは、保存しない。タブを離れるか、見せる実行が替わるときは、呼ぶ側が `key` を替えて、決め直す。
 * ボタンは、サーバーが頼めると言ったとき(`reviewPost.requestable`)だけ出す。
 *
 * @param props `itemId` はタスクの ID。`runId` は、見せる結果の実行の ID。`canRetry` は、タスクに「やり直す」の操作があるか。
 */
export function ReviewResult({
  itemId,
  runId,
  report,
  reviewPost,
  findingFixes,
  canRetry,
}: {
  itemId: string;
  runId: string;
  report: ReviewReport;
  reviewPost: Run["reviewPost"];
  findingFixes: Run["findingFixes"];
  canRetry: boolean;
}) {
  // 縮めるかは、タブを開いたときの投稿の状態で決め、その実行を見ている間は替えない。
  // 開いている間に、投稿が済んで状態が替わっても、読んでいる並びを、読む人の下で組み替えないためである。
  // 保存はしない。タブを離れるか、見せる実行が替わる(`key`)と、決め直す。
  const [compact] = useState(() => reviewIsOnGithub(reviewPost));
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
      compact={compact}
      openFindings={open}
      onToggleFinding={toggle}
      postAction={postAction}
      canRetry={canRetry}
    />
  );
}
