import type { WorkItemStatus } from "@/shared/api-types";
import { STATUS_LABELS } from "@/shared/work-item-labels";

/** 元の項目の「レビュー」の行が、レビューの項目の状態を言うのに使う値。 */
type ReviewState = {
  readonly status: WorkItemStatus;
  /** 最新の報告の指摘の件数。報告がないか、決まった形で書けなかったときは null。 */
  readonly findingCount: number | null;
  /** 待機中のレビューが、再レビューを待っているか。 */
  readonly rereviewPending: boolean;
};

// 指摘の件数。分からなければ言わない。
function findingsText(count: number | null): string | undefined {
  if (count === null) return undefined;
  return count === 0 ? "指摘なし" : `指摘 ${count} 件`;
}

/**
 * 元の項目の「レビュー」の行が出す、レビューの項目の状態を、短い1つの文字列で言う。
 *
 * 確認待ちは、状態の文字(`STATUS_LABELS`)に、分かっているときは指摘の件数を、「・」でつなぐ。
 * ほかの状態は、状態の文字だけを言う。
 * 進行中は「レビュー中」、再レビューを待つ間は「再レビュー待ち」と言う。
 * 完了したレビューは、状態の文字より指摘の件数が知りたいので、件数だけを言う。
 * 指摘の中身は、含めない(エージェントが書いた文のため)。
 *
 * @param review レビューの項目の状態と、指摘の件数と、再レビューを待っているか。
 * @returns 例: 「確認待ち・指摘 5 件」「レビュー中」「再レビュー待ち」「指摘なし」。
 */
export function reviewStateText(review: ReviewState): string {
  if (review.status === "running") return "レビュー中";
  if (review.rereviewPending) return "再レビュー待ち";
  const findings = findingsText(review.findingCount);
  if (review.status === "done") return findings ?? STATUS_LABELS.done;
  if (review.status === "reported" && findings !== undefined) {
    return `${STATUS_LABELS.reported}・${findings}`;
  }
  return STATUS_LABELS[review.status];
}
