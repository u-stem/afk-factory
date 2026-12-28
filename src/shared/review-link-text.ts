import type { WorkItemStatus } from "@/shared/api-types";
import type { FindingFixWait } from "@/shared/finding-fix-text";
import { STATUS_LABELS } from "@/shared/work-item-labels";

/** 元のタスクの「レビュー」の行が、レビューのタスクの状態を言うのに使う値。 */
type ReviewState = {
  readonly status: WorkItemStatus;
  /** 最新の報告の指摘の件数。報告がないか、決まった形で書けなかったときは null。 */
  readonly findingCount: number | null;
  /** 着手待ちのレビューが、再レビューを待っているか。 */
  readonly rereviewPending: boolean;
  /** 確認待ちのレビューが、指摘を渡すこと、指摘の修正、その後の再レビューを待っているときの、待っているもの。 */
  readonly findingFixWait?: FindingFixWait | null | undefined;
};

// 確認待ちのレビューが、ファクトリーの進めるものを待っている間の文。一覧の行と同じことを、指摘の件数なしで短く言う。
// 人の出番でないので、「確認待ち」とは言わない。再レビューを待つ文は、着手待ちのレビューと同じ「再レビュー待ち」である。
const WAIT_STATE_TEXTS = {
  handoff_pending: "指摘を渡す待ち",
  fix_queued: "指摘の修正待ち",
  fix_update_hold: "指摘の修正待ち",
  fix_update_pending: "指摘の修正待ち",
  fix_usage_threshold: "指摘の修正待ち",
  fix_usage_limit: "指摘の修正待ち",
  fix_running: "指摘を修正中",
  rereview_pending: "再レビュー待ち",
} as const satisfies Record<FindingFixWait, string>;

/**
 * 指摘の件数の文。
 *
 * @param count 指摘の件数。分からなければ null。
 * @returns 例: 「指摘5件」「指摘なし」。分からなければ undefined。
 */
export function findingsText(count: number | null): string | undefined {
  if (count === null) return undefined;
  return count === 0 ? "指摘なし" : `指摘${count}件`;
}

/**
 * 元のタスクの「レビュー」の行が出す、レビューのタスクの状態を、短い1つの文字列で言う。
 *
 * 確認待ちは、状態の文字(`STATUS_LABELS`)に、分かっているときは指摘の件数を、「・」でつなぐ。
 * ほかの状態は、状態の文字だけを言う。
 * 進行中は「レビュー中」、再レビューを待つ間は「再レビュー待ち」と言う。
 * 確認待ちで、渡した指摘の修正かその後の再レビューを待っているとき(`findingFixWait`)は、人の出番ではないので、「確認待ち」とは言わずに、待っているものを言う。
 * 完了したレビューは、状態の文字より指摘の件数が知りたいので、件数だけを言う。
 * 指摘の中身は、含めない(エージェントが書いた文のため)。
 *
 * @param review レビューのタスクの状態と、指摘の件数と、再レビューを待っているか。
 * @returns 例: 「確認待ち・指摘5件」「レビュー中」「再レビュー待ち」「指摘なし」。
 */
export function reviewStateText(review: ReviewState): string {
  if (review.status === "running") return "レビュー中";
  if (review.rereviewPending) return "再レビュー待ち";
  if (review.status === "reported" && review.findingFixWait != null) {
    return WAIT_STATE_TEXTS[review.findingFixWait];
  }
  const findings = findingsText(review.findingCount);
  if (review.status === "done") return findings ?? STATUS_LABELS.done;
  if (review.status === "reported" && findings !== undefined) {
    return `${STATUS_LABELS.reported}・${findings}`;
  }
  return STATUS_LABELS[review.status];
}
