import type { WorkItemStatus } from "@/client/features/work-items/api/work-items-api";
import { isReportEntry } from "@/client/features/work-items/lib/investigation-result";

/**
 * 説明を持たない項目(`hasDescription`)を開いたときに着くタブを決める。レビューと監査である。
 *
 * 元の項目の「レビュー」の行と「監査を開く」と、`/items/:id` を開いたときに使う。
 *
 * 結果を読める状態(`isReportEntry`)は、結果のタブを開く。人が読みに行くのは結果であるため。
 * ほかの状態は、結果がまだないので、状況のタブを開く。
 *
 * @param status レビューか監査の項目の状態。
 */
export function resultOrRunsTab(status: WorkItemStatus): "result" | "runs" {
  return isReportEntry({ kind: "review", status }) ? "result" : "runs";
}
