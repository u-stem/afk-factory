import { isScreenOrTabOf } from "@/client/lib/arrival-focus";
import { isMenuPath } from "@/client/lib/menu-screen";
import { belongsToStats, isStatsPath } from "@/client/lib/stats-path";
import { isWorkItemsPath } from "@/client/lib/work-items-path";

/**
 * スマホの画面の切り替わりの向き。`index.css` の `:active-view-transition-type()` が、同じ名前で動きを決める。
 *
 * `screen-forward` は奥の画面へ進む動き、`screen-back` は手前の画面へ戻る動きである。
 */
export type ScreenTransition = "screen-forward" | "screen-back";

/** 切り替わりの向きを決めるための、画面の場所。 */
export type ScreenPlace = {
  readonly pathname: string;
  /** 履歴の中の位置(`__TSR_index`)。 */
  readonly historyIndex: number;
  /** 画面を見分ける鍵(`screenKey`)。同じ画面のタブどうしは、同じ値になる。 */
  readonly screen: string;
};

// 手前に画面を持たない画面のうち、タブを持たないもの。
const TOP_SCREENS: ReadonlySet<string> = new Set([
  "/",
  "/menu",
  "/welcome-back",
]);

// 手前に画面を持たない画面か。下の帯が開く3つと、離席から戻ったときの画面である。統計は、どのタブでもそうである。
function isTopScreen(pathname: string): boolean {
  return TOP_SCREENS.has(pathname) || isStatsPath(pathname);
}

// 下の帯の、どの項目に属するか。どれにも属さない画面は、それぞれが1つの組になる。
function sectionOf(pathname: string): string {
  if (isWorkItemsPath(pathname)) return "work-items";
  if (belongsToStats(pathname)) return "stats";
  return isMenuPath(pathname) ? "menu" : pathname;
}

/**
 * スマホで、画面が切り替わるときの向きを決める。
 *
 * 下の帯の項目を替えたときと、同じ画面のタブを移ったときは、動かさない。iOS のタブと同じである。
 * 直接開いた画面から上の階層へ移ると、履歴の上では進むが、手前へ戻る動きにする。
 *
 * @param from 移り始めに出ていた画面。最初の読み込みでは undefined。
 * @param to 移る先の画面。
 * @returns 動かさないなら undefined。
 */
export function screenTransition(
  from: ScreenPlace | undefined,
  to: ScreenPlace,
): ScreenTransition | undefined {
  if (from === undefined || from.screen === to.screen) return undefined;
  const toTop = isTopScreen(to.pathname);
  if (toTop && isTopScreen(from.pathname)) return undefined;
  if (to.historyIndex < from.historyIndex) return "screen-back";
  // 履歴の位置が同じなら、開いている画面の置き換えで、人は進んでも戻ってもいない。
  if (to.historyIndex === from.historyIndex) return undefined;
  if (toTop) {
    return sectionOf(from.pathname) === sectionOf(to.pathname)
      ? "screen-back"
      : undefined;
  }
  return isScreenOrTabOf(from.pathname, to.pathname)
    ? "screen-back"
    : "screen-forward";
}
