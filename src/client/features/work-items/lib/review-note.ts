import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { findingsText, reviewStateText } from "@/shared/review-link-text";

/**
 * 詳細の「レビュー」の行の、番号の右に添える文字を決める。
 *
 * 番号だけでは困るときだけ添える。文字が付いている行だけが、見る理由のある行になるようにするため。
 * - 終わっていない: どこまで進んだかを言う(`reviewStateText`)。マージしてよいかの判断に使うため
 * - 人が見る指摘がある: 件数だけを言う。「確認待ち」と添えると、このタスクの状態に読めるため
 * - 指摘がないか、終わっている: 添えない
 *
 * `afktory show` は、見出しの並びで読むので、いつも状態を言う(`reviewStateText`)。
 *
 * @param review 詳細の API の `review`。
 * @returns 添える文字。添えないときは undefined。
 */
export function reviewNoteOf(
  review: Pick<
    NonNullable<WorkItemDetail["review"]>,
    "status" | "findingCount" | "rereviewPending" | "findingFixWait"
  >,
): string | undefined {
  if (review.status === "done") return undefined;
  if (review.status !== "reported" || review.findingFixWait !== null) {
    return reviewStateText(review);
  }
  if (review.findingCount === 0) return undefined;
  return findingsText(review.findingCount) ?? reviewStateText(review);
}
