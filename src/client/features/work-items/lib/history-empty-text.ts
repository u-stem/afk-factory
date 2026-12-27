import type { DoneView } from "@/client/features/work-items/lib/work-item-views";
import { doneEmptyText } from "@/shared/empty-text";

// 終わった項目はあるが、選んだものがないときの文。プロダクトのページでは、先頭に「このプロダクトの」を足す。
const VIEW_EMPTY_TEXTS = {
  work: "終了した作業項目は、レビューと監査のほかにありません。",
  reviews: "終了したレビューはまだありません。",
  audits: "終了した監査はまだありません。",
} as const satisfies Record<Exclude<DoneView, "all">, string>;

/**
 * 履歴が空のときの文を決める。
 *
 * 絞っていて、終わった項目がほかにあれば、絞ったものがないことを言う。「終了した作業項目はまだありません。」は、嘘になるため。
 *
 * @param state.inProduct プロダクトのページか。
 * @param state.finishedCount 同じ範囲(全体か、そのプロダクト)の、終わった項目の数。レビューと監査も数える。
 * @param state.view 出している一覧が並べるもの。
 * @returns 空の表示の文。
 */
export function historyEmptyText({
  inProduct,
  finishedCount,
  view,
}: {
  inProduct: boolean;
  finishedCount: number;
  view: DoneView;
}): string {
  if (view === "all" || finishedCount === 0) return doneEmptyText(inProduct);
  return `${inProduct ? "このプロダクトの" : ""}${VIEW_EMPTY_TEXTS[view]}`;
}
