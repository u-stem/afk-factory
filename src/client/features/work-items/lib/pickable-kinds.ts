import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import { WORK_ITEM_KINDS } from "@/shared/work-item-labels";

/**
 * 編集のダイアログで選べる種別。
 *
 * 種別は、作った後に初期設定へも、初期設定からも変えられない(境界を越える変更は、サーバーが断る)。
 * 追加のダイアログは、4つの種別をすべて並べ、リポジトリに合わないものを押せない形にする(`kindAvailability`)。
 */
export const EDIT_KINDS: readonly WorkItemKind[] = WORK_ITEM_KINDS.filter(
  (kind) => kind !== "setup",
);

/**
 * 編集のダイアログで選べる種別か。
 *
 * @param kind 種別の名前。
 */
export function isEditKind(
  kind: string,
): kind is Exclude<WorkItemKind, "setup"> {
  return EDIT_KINDS.some((editable) => editable === kind);
}

/**
 * 編集のダイアログの、種別の欄の出し方を決める。
 *
 * 選べる種別の項目は、選ぶ欄(`choose`)に出す。
 * 初期設定の項目の種別は、選べず、変えられもない。選べるように見せないため、変えられない値(`fixed`)として出す。
 *
 * @param kind 欄に出す種別。
 */
export function kindFieldMode(kind: WorkItemKind): "choose" | "fixed" {
  return isEditKind(kind) ? "choose" : "fixed";
}
