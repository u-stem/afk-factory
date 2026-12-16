import { isOnScreen } from "@/client/lib/arrival-focus";

/** 統計の画面の5つのタブのパス。タブの名前(`pullRequests`、`reviews`、`changes`、`models`、`audits`)から引く。 */
export const STATS_TAB_PATHS = {
  pullRequests: "/stats/pull-requests",
  reviews: "/stats/reviews",
  changes: "/stats/changes",
  models: "/stats/models",
  audits: "/stats/audits",
} as const;

/**
 * パスが、統計の画面(5つのタブと、タブを決める前の根 `/stats`)かを決める。末尾の `/` は除いて比べる。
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
 * 根(`/stats`)へ移ると、PR のタブへ置き換わり、開いているタブと期間が失われるため、すでに統計の画面にいるときは動かさない。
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
