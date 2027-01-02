import { isOnScreen } from "@/client/lib/arrival-focus";
import type { ScreenLink } from "@/client/lib/back-target";

/** 統計の画面のタブのパス。タブの名前から引く。 */
export const STATS_TAB_PATHS = {
  overview: "/stats/overview",
  quality: "/stats/quality",
  costs: "/stats/costs",
  failures: "/stats/failures",
} as const;

/** 統計の「品質」のタブ。提案の一覧の「戻る」が、直前の画面がわからないときに指す。 */
export const STATS_QUALITY_SCREEN: ScreenLink = {
  title: "統計",
  href: STATS_TAB_PATHS.quality,
};

// 「統計」から開く画面の、パスの最初の区切り。提案は、「品質」のタブから開く。
const BEHIND_STATS: ReadonlySet<string> = new Set(["stats", "proposals"]);

/**
 * パスが、サイドバーとスマホの下の帯の「統計」に属する画面かを決める。
 *
 * @param pathname 比べるパス。
 * @returns 「統計」を選ばれた状態にするなら true。
 */
export function belongsToStats(pathname: string): boolean {
  return BEHIND_STATS.has(pathname.split("/")[1] ?? "");
}

/**
 * パスが、統計の画面(すべてのタブと、タブを決める前の根 `/stats`)かを決める。末尾の `/` は除いて比べる。
 *
 * @param pathname 比べるパス。問い合わせとハッシュは含めない。
 */
export function isStatsPath(pathname: string): boolean {
  return (
    isOnScreen(pathname, "/stats") ||
    Object.values(STATS_TAB_PATHS).some((path) => isOnScreen(pathname, path))
  );
}

/**
 * 統計へ移るリンクを押したとき、動かさないかを決める。
 *
 * 根(`/stats`)へ移ると、「概要」のタブへ置き換わり、開いているタブ、期間、絞り込みが失われるため、すでに統計の画面にいるときは動かさない。
 * 動かさないのは、開いている画面(解決済み)も、移る先として待っている画面も、統計の画面のときだけ。
 * 別の画面へ移るのを待っているときは、動かすと、その移動が済んでしまうため。
 *
 * @param resolvedPath 開いている画面のパス。読み込みが済んでいなければ undefined。
 * @param targetPath 今の移る先のパス。移っていなければ、開いている画面と同じ。
 */
export function staysOnStats(
  resolvedPath: string | undefined,
  targetPath: string,
): boolean {
  return (
    resolvedPath !== undefined &&
    isStatsPath(resolvedPath) &&
    isStatsPath(targetPath)
  );
}
