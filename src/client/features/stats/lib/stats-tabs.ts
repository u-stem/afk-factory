import type { Stats } from "@/client/features/stats/api/stats-api";
import {
  type TrendMetricId,
  type TrendModel,
  trendModel,
  trendTitle,
} from "@/client/features/stats/lib/stats-chart";
import {
  periodSearchValue,
  type StatsPeriod,
} from "@/client/features/stats/lib/stats-period";
import {
  type DetailColumns,
  failureDetails,
  failureTiles,
  pullRequestDetails,
  pullRequestTiles,
  reviewDetails,
  reviewTiles,
  type StatTile,
} from "@/client/features/stats/lib/stats-view";
import { STATS_TAB_PATHS } from "@/client/lib/stats-path";
import { jstDayNoon } from "@/shared/calendar-day";
import { FAILURE_TEXT } from "@/shared/metrics-text";

/** 統計の画面のタブ。 */
export type StatsTab = keyof typeof STATS_TAB_PATHS;

/** 大きな数字と推移と明細を持つタブ。「変更」と「モデル」のタブは表だけを、「監査」のタブは監査の数だけを持つ。 */
export type SummaryTab = Exclude<StatsTab, "changes" | "models" | "audits">;

// タブの並び順と名前。PR、レビュー、変更、モデル、監査、失敗の順にする。
export const STATS_TABS: readonly { tab: StatsTab; label: string }[] = [
  { tab: "pullRequests", label: "PR" },
  { tab: "reviews", label: "レビュー" },
  { tab: "changes", label: "変更" },
  { tab: "models", label: "モデル" },
  { tab: "audits", label: "監査" },
  { tab: "failures", label: FAILURE_TEXT.title },
];

/**
 * 描いているタブを決める。
 *
 * 位置ではなく、描いているマッチで決める。移る先の読み込みを待つ間は、前のタブの本文が出ているため。
 * どちらでもなければ、「PR」のタブである。
 *
 * @param matched 描いているマッチに、レビュー、変更、モデル、監査、失敗のタブがあるか。
 * @returns 描いているタブ。
 */
export function activeStatsTab(matched: {
  readonly reviews: boolean;
  readonly changes: boolean;
  readonly models: boolean;
  readonly audits: boolean;
  readonly failures: boolean;
}): StatsTab {
  if (matched.failures) return "failures";
  if (matched.audits) return "audits";
  if (matched.models) return "models";
  if (matched.changes) return "changes";
  return matched.reviews ? "reviews" : "pullRequests";
}

/**
 * タブへ移るリンクの行き先を作る。今の期間を引き継ぐ。
 *
 * 既定の期間は書かない(`periodSearchValue`)。既定の期間を指す URL を、アプリが2つ作らないため。
 *
 * @param tab 移るタブ。
 * @param period 今の期間。
 * @returns パスと問い合わせ。
 */
export function statsTabLink(
  tab: StatsTab,
  period: StatsPeriod,
): {
  readonly to: (typeof STATS_TAB_PATHS)[StatsTab];
  readonly search: { readonly period: StatsPeriod | undefined };
} {
  return {
    to: STATS_TAB_PATHS[tab],
    search: { period: periodSearchValue(period) },
  };
}

/**
 * 期間を選んだときの移動を作る。開いているタブのまま、期間だけを替える。
 *
 * 履歴は足さず(`replace`)、スクロールの位置も保つ。見る範囲の切り替えで、別の画面へ移るのではないため。
 *
 * @param tab 開いているタブ。
 * @param period 選んだ期間。
 * @returns 移る先のパス、問い合わせ、移り方。
 */
export function statsPeriodNavigation(
  tab: StatsTab,
  period: StatsPeriod,
): {
  readonly to: (typeof STATS_TAB_PATHS)[StatsTab];
  readonly search: { readonly period: StatsPeriod | undefined };
  readonly replace: true;
  readonly resetScroll: false;
} {
  return { ...statsTabLink(tab, period), replace: true, resetScroll: false };
}

/** タブの本文を作る材料。 */
export type StatsTabView = {
  readonly tiles: readonly StatTile[];
  /** 推移の節の見出し。 */
  readonly chartTitle: string;
  readonly chart: TrendModel;
  readonly details: DetailColumns;
};

// タブごとの、大きな数字の並びの鍵、大きな数字、明細の組。鍵の並びは、大きな数字の並びと同じである。先頭が、選んでいないときの数になる。
const TAB_DEFS: Readonly<
  Record<
    SummaryTab,
    {
      readonly metrics: readonly [TrendMetricId, ...TrendMetricId[]];
      readonly tiles: (
        metrics: Stats["metrics"],
        series: Stats["series"],
        now: Date,
      ) => readonly StatTile[];
      readonly details: (metrics: Stats["metrics"], now: Date) => DetailColumns;
    }
  >
> = {
  pullRequests: {
    metrics: [
      "mergedUntouched",
      "stoppedRuns",
      "medianMsInReview",
      "costUsdPerMerge",
    ],
    tiles: pullRequestTiles,
    details: pullRequestDetails,
  },
  reviews: {
    metrics: ["reviewCount", "costUsdPerReview", "withoutFindings", "withMust"],
    tiles: reviewTiles,
    details: reviewDetails,
  },
  failures: {
    metrics: ["stoppedRunCount", "internalErrors", "unexpectedStops"],
    tiles: failureTiles,
    details: failureDetails,
  },
};

/**
 * 推移に出す数を決める。
 *
 * 選んだ数が、開いているタブの大きな数字にあれば、それを使う。ほかのタブの数や、選んでいないときは、先頭の数にする。
 *
 * @param tab 開くタブ。
 * @param chosen 選んでいる数。選んでいなければ undefined。
 * @returns 推移に出す数の鍵。
 */
export function resolveTrendMetric(
  tab: SummaryTab,
  chosen: TrendMetricId | undefined,
): TrendMetricId {
  const { metrics } = TAB_DEFS[tab];
  return metrics.find((id) => id === chosen) ?? metrics[0];
}

/**
 * 「PR」「レビュー」「失敗」のタブの本文を作る。3つのタブは、枠が読んだ同じ数字を、別の組で見せる。
 *
 * @param tab 開くタブ。
 * @param stats 枠のルートが読んだ数字。
 * @param metric 推移に出す数。`resolveTrendMetric` で決めたもの。
 * @returns 大きな数字、推移の見出しとグラフの形、明細。
 */
export function statsTabView(
  tab: SummaryTab,
  stats: Stats,
  metric: TrendMetricId,
): StatsTabView {
  const def = TAB_DEFS[tab];
  const now = jstDayNoon(stats.range.until);
  return {
    tiles: def.tiles(stats.metrics, stats.series, now),
    chartTitle: trendTitle(stats.series.by),
    chart: trendModel(stats.series, stats.range.until, metric),
    details: def.details(stats.metrics, now),
  };
}
