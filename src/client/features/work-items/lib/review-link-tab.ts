import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import { isReportEntry } from "@/client/features/work-items/lib/investigation-result";

/**
 * レビューの項目を開いたときに着くタブを決める。元の項目の「レビュー」の行と、`/items/:id` を開いたときに使う。
 *
 * 結果を読める状態(`isReportEntry`)は、結果のタブを開く。人が読みに行くのは結果であるため。
 * ほかの状態は、結果がまだないので、状況のタブを開く。レビューは説明を持たないため(`hasDescription`)。
 *
 * @param status レビューの項目の状態。
 */
export function reviewLinkTab(status: WorkItemStatus): "result" | "runs" {
  return isReportEntry({ kind: "review", status }) ? "result" : "runs";
}
