import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";

/**
 * 元の項目の「レビュー」の行が開く、レビューの項目のタブを決める。
 *
 * 結果を読める状態(確認待ちと完了)は、結果のタブを開く。人が読みに行くのは結果であるため。
 * ほかの状態は、結果がまだないので、説明のタブを開く(直接開いたときと同じである)。
 *
 * @param status レビューの項目の状態。
 */
export function reviewLinkTab(
  status: WorkItemStatus,
): "result" | "description" {
  return status === "reported" || status === "done" ? "result" : "description";
}
