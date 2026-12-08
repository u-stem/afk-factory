import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import { WORK_ITEM_KINDS } from "@/shared/work-item-labels";

/**
 * 追加と編集のダイアログで選べる種別。
 *
 * 初期設定は、画面からはまだ足せない。
 * Issue #106 の 2 つ目の PR で、リポジトリに設定のファイルがないときに、追加のダイアログが初期設定を選べるようにする。
 * CLI と MCP の入口は、初期設定の項目を足せる。
 */
export const PICKABLE_KINDS: readonly WorkItemKind[] = WORK_ITEM_KINDS.filter(
  (kind) => kind !== "setup",
);

/**
 * ダイアログで選べる種別か。
 *
 * @param kind 種別の名前。
 */
export function isPickableKind(
  kind: string,
): kind is Exclude<WorkItemKind, "setup"> {
  return PICKABLE_KINDS.some((pickable) => pickable === kind);
}

/**
 * 種別の欄の出し方を決める。
 *
 * 選べる種別の項目は、選ぶ欄(`choose`)に出す。
 * 初期設定の項目の種別は、選べず、変えられもしない(境界を越える変更は、サーバーが断る)。
 * 選べるように見せないため、変えられない値(`fixed`)として出す。
 *
 * @param kind 欄に出す種別。
 */
export function kindFieldMode(kind: WorkItemKind): "choose" | "fixed" {
  return isPickableKind(kind) ? "choose" : "fixed";
}
