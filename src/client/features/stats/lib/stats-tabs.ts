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
  costDetails,
  type DetailColumns,
  failureDetails,
  type StatTile,
  statTile,
} from "@/client/features/stats/lib/stats-view";
import { STATS_TAB_PATHS } from "@/client/lib/stats-path";
import { jstDayNoon } from "@/shared/calendar-day";
import { FAILURE_TEXT, SPENDING_TEXT } from "@/shared/metrics-text";

/** 統計の画面のタブ。 */
export type StatsTab = keyof typeof STATS_TAB_PATHS;

// タブの並び順と名前。データの種類ではなく、答える問いで分ける(`docs/ui/stats.md` の「場所」)。
export const STATS_TABS: readonly { tab: StatsTab; label: string }[] = [
  { tab: "overview", label: "概要" },
  { tab: "quality", label: "品質" },
  { tab: "costs", label: SPENDING_TEXT.title },
  { tab: "failures", label: FAILURE_TEXT.title },
];

/**
 * 描いているタブを決める。
 *
 * 位置ではなく、描いているマッチで決める。移る先の読み込みを待つ間は、前のタブの本文が出ているため。
 * どれでもなければ、「概要」のタブである。
 *
 * @param matched 描いているマッチに、品質、費用、失敗のタブがあるか。
 * @returns 描いているタブ。
 */
export function activeStatsTab(matched: {
  readonly quality: boolean;
  readonly costs: boolean;
  readonly failures: boolean;
}): StatsTab {
  if (matched.failures) return "failures";
  if (matched.costs) return "costs";
  return matched.quality ? "quality" : "overview";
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

// タブごとの、大きな数字の並びと、明細。並びの先頭が、選んでいないときの、推移に出す数になる。
// 明細のないタブは、大きな数字と推移の下に、タブごとの節だけを置く(`docs/ui/stats.md` の「並び」)。
const TAB_DEFS: Readonly<
  Record<
    StatsTab,
    {
      readonly metrics: readonly [TrendMetricId, ...TrendMetricId[]];
      readonly details: (metrics: Stats["metrics"], now: Date) => DetailColumns;
    }
  >
> = {
  overview: {
    metrics: ["mergedCount", "mergedUntouched", "laterDefects", "totalCost"],
    details: () => [],
  },
  quality: {
    metrics: [
      "laterDefects",
      "postMergeCiFailures",
      "withMust",
      "withoutFindings",
    ],
    details: () => [],
  },
  costs: {
    metrics: ["totalCost", "costUsdPerMerge", "costUsdPerReview"],
    details: costDetails,
  },
  failures: {
    metrics: [
      "stoppedRuns",
      "internalErrors",
      "unexpectedStops",
      "medianMsInReview",
    ],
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
  tab: StatsTab,
  chosen: TrendMetricId | undefined,
): TrendMetricId {
  const { metrics } = TAB_DEFS[tab];
  return metrics.find((id) => id === chosen) ?? metrics[0];
}

/**
 * タブの本文のうち、大きな数字、推移、明細を作る。どのタブも、枠が読んだ同じ数字を、別の組で見せる。
 *
 * @param tab 開くタブ。
 * @param stats 枠のルートが読んだ数字。
 * @param metric 推移に出す数。`resolveTrendMetric` で決めたもの。
 * @returns 大きな数字、推移の見出しとグラフの形、明細。
 */
export function statsTabView(
  tab: StatsTab,
  stats: Stats,
  metric: TrendMetricId,
): StatsTabView {
  const def = TAB_DEFS[tab];
  const now = jstDayNoon(stats.range.until);
  return {
    tiles: def.metrics.map((id) => statTile(id, stats, now)),
    chartTitle: trendTitle(stats.series.by),
    chart: trendModel(stats.series, stats.range.until, metric),
    details: def.details(stats.metrics, now),
  };
}
