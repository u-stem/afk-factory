import type { DoneView } from "@/client/features/work-items/lib/work-item-views";
import type { ListTab, TabCounts } from "@/client/lib/list-tabs";
import { DONE_EMPTY_TEXT, unfinishedEmptyText } from "@/shared/empty-text";

// タブごとの、空のときの文。プロダクトのページでは、先頭に「このプロダクトの」を足す。
const EMPTY_TEXTS = {
  attention: "対応が必要な作業項目はありません。",
  auto: "自動で進める作業項目はありません。",
  held: "保留中の作業項目はありません。",
  done: DONE_EMPTY_TEXT,
} as const satisfies Record<ListTab, string>;

/**
 * 作業項目がまだ1件もない(使い始め)かを決める。
 *
 * どのタブにも項目がなく、終わった項目もないときだけ true。
 * 終わった項目は、一覧の読み込みが数だけを返す。使い始めかを決めるために、数を読む。
 *
 * @param counts 区切るタブごとの、項目の数(同じ範囲の)。
 * @param finishedCount 同じ範囲(全体か、そのプロダクト)の、終わった項目の数。
 */
export function isFirstRun(counts: TabCounts, finishedCount: number): boolean {
  return (
    counts.attention + counts.auto + counts.held === 0 && finishedCount === 0
  );
}

// 終わった項目はあるが、選んだものがないときの文。「すべて」では、項目がなければ、終わった項目もない。プロダクトのページでは、先頭に「このプロダクトの」を足す。
const DONE_VIEW_EMPTY_TEXTS = {
  work: "終了した作業項目は、レビューと監査のほかにありません。",
  reviews: "終了したレビューはまだありません。",
  audits: "終了した監査はまだありません。",
} as const satisfies Record<Exclude<DoneView, "all">, string>;

/**
 * タブが空のときの文を決める。
 *
 * どのタブも、一文だけを出す。追加のボタンは上の帯にあるので、案内は足さない。
 * 使い始めは、どのタブも、同じ文(「作業項目はまだありません。」)を出す。タブごとの文は、ほかのタブに項目があるときの言い方であるため。
 *
 * @param tab 空のタブ。
 * @param inProduct プロダクトのページか。
 * @param firstRun 使い始めか(`isFirstRun`)。
 * @returns 空の表示の文。
 */
export function tabEmptyText(
  tab: ListTab,
  inProduct: boolean,
  firstRun: boolean,
): string {
  if (firstRun) return unfinishedEmptyText(inProduct, 0);
  return `${inProduct ? "このプロダクトの" : ""}${EMPTY_TEXTS[tab]}`;
}

/**
 * 終了のタブが空のときの文を決める。
 *
 * 絞っていて、終わった項目がほかにあれば、絞ったものがないことを言う。「終了した作業項目はまだありません。」は、嘘になるため。
 *
 * @param state.inProduct プロダクトのページか。
 * @param state.firstRun 使い始めか(`isFirstRun`)。
 * @param state.finishedCount 同じ範囲(全体か、そのプロダクト)の、終わった項目の数。レビューと監査も数える。
 * @param state.view 出している一覧が並べるもの。
 * @returns 空の表示の文。
 */
export function doneTabEmptyText({
  inProduct,
  firstRun,
  finishedCount,
  view,
}: {
  inProduct: boolean;
  firstRun: boolean;
  finishedCount: number;
  view: DoneView;
}): string {
  if (firstRun || view === "all" || finishedCount === 0) {
    return tabEmptyText("done", inProduct, firstRun);
  }
  return `${inProduct ? "このプロダクトの" : ""}${DONE_VIEW_EMPTY_TEXTS[view]}`;
}
