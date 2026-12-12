import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import { isReportEntry } from "@/client/features/work-items/lib/investigation-result";

/**
 * 元の項目の「レビュー」の行が開く、レビューの項目のタブを決める。
 *
 * 結果を読める状態(`isReportEntry`)は、結果のタブを開く。人が読みに行くのは結果であるため。
 * ほかの状態は、結果がまだないので、説明のタブを開く(直接開いたときと同じである)。
 *
 * @param status レビューの項目の状態。
 */
export function reviewLinkTab(
  status: WorkItemStatus,
): "result" | "description" {
  return isReportEntry({ kind: "review", status }) ? "result" : "description";
}
