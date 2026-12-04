import type {
  WorkItemKind,
  WorkItemStatus,
  WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import { isFinished } from "@/client/features/work-items/lib/work-item-sections";

/**
 * 一覧の行の、タイトルの左(狭い幅では番号の隣)に出すもの。
 *
 * - `kind`: 未完了の項目の種別。区切りの見出しが状態を示すので、行には種別を出す
 * - `status`: 終わった項目の結果(完了か中止)。完了の表示は区切らず、1本に並べるため
 */
export type RowLead =
  | { readonly kind: "kind"; readonly value: WorkItemKind }
  | { readonly kind: "status"; readonly value: WorkItemStatus };

/**
 * 一覧の行の、タイトルの左に出すものを決める。
 *
 * @param item 行の作業項目。
 * @returns 終わった項目なら結果、ほかは種別。
 */
export function rowLeadOf(
  item: Pick<WorkItemSummary, "kind" | "status">,
): RowLead {
  return isFinished(item.status)
    ? { kind: "status", value: item.status }
    : { kind: "kind", value: item.kind };
}

/**
 * 一覧の行の右端に出す日付を決める。
 *
 * @param item 行の作業項目。
 * @returns 時刻(ISO 8601)。終わった項目は、最後の実行の終わった時刻で、分からなければ null。ほかは登録した時刻。
 */
export function rowDateOf(
  item: Pick<WorkItemSummary, "status" | "createdAt" | "run">,
): string | null {
  return isFinished(item.status)
    ? (item.run?.finishedAt ?? null)
    : item.createdAt;
}
