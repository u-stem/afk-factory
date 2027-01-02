import type { Stats } from "@/client/features/stats/api/stats-api";
import {
  type TrendMetricId,
  type TrendModel,
  trendModel,
  trendTitle,
} from "@/client/features/stats/lib/stats-chart";
import {
  type StatsCondition,
  type StatsSearch,
  statsSearchOf,
} from "@/client/features/stats/lib/stats-period";
import { factoryWideNote } from "@/client/features/stats/lib/stats-scope";
import {
  type StatTile,
  statTile,
  TILE_LABELS,
} from "@/client/features/stats/lib/stats-view";
import { STATS_TAB_PATHS } from "@/client/lib/stats-path";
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
 * タブへ移るリンクの行き先を作る。今の期間と絞り込みを引き継ぐ。
 *
 * 既定の期間は書かない(`statsSearchOf`)。既定の期間を指す URL を、アプリが2つ作らないため。
 *
 * @param tab 移るタブ。
 * @param condition 今の期間と絞り込み。
 * @returns パスと問い合わせ。
 */
export function statsTabLink(
  tab: StatsTab,
  condition: StatsCondition,
): {
  readonly to: (typeof STATS_TAB_PATHS)[StatsTab];
  readonly search: StatsSearch;
} {
  return { to: STATS_TAB_PATHS[tab], search: statsSearchOf(condition) };
}

/**
 * 期間か絞り込みを選んだときの移動を作る。開いているタブのまま、見せる範囲だけを替える。
 *
 * 履歴は足さず(`replace`)、スクロールの位置も保つ。見る範囲の切り替えで、別の画面へ移るのではないため。
 *
 * @param tab 開いているタブ。
 * @param condition 選んだ後の、期間と絞り込み。
 * @returns 移る先のパス、問い合わせ、移り方。
 */
export function statsConditionNavigation(
  tab: StatsTab,
  condition: StatsCondition,
): ReturnType<typeof statsTabLink> & {
  readonly replace: true;
  readonly resetScroll: false;
} {
  return { ...statsTabLink(tab, condition), replace: true, resetScroll: false };
}

/** タブの本文を作る材料。 */
export type StatsTabView = {
  readonly tiles: readonly StatTile[];
  /** 推移の節の見出し。 */
  readonly chartTitle: string;
  readonly chart: TrendModel;
};

// タブごとの、大きな数字の並び。並びの先頭が、選んでいないときの、推移に出す数になる。
const TAB_METRICS: Readonly<
  Record<StatsTab, readonly [TrendMetricId, ...TrendMetricId[]]>
> = {
  overview: ["mergedCount", "mergedUntouched", "laterDefects", "totalCost"],
  quality: [
    "laterDefects",
    "postMergeCiFailures",
    "withMust",
    "withoutFindings",
  ],
  costs: ["totalCost", "costUsdPerMerge", "costUsdPerReview"],
  failures: [
    "stoppedRuns",
    "internalErrors",
    "unexpectedStops",
    "medianMsInReview",
  ],
};

/**
 * 数字を読み込む間に出す、タブの大きな数字の名前。
 *
 * @param tab 開くタブ。
 * @returns 数字の名前。並びは、読み終えた後の大きな数字と同じである。
 */
export function statsTabLabels(tab: StatsTab): readonly string[] {
  return TAB_METRICS[tab].map((id) => TILE_LABELS[id]);
}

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
  const metrics = TAB_METRICS[tab];
  return metrics.find((id) => id === chosen) ?? metrics[0];
}

/**
 * タブの本文のうち、大きな数字と推移を作る。どのタブも、枠が読んだ同じ数字を、別の組で見せる。
 *
 * @param tab 開くタブ。
 * @param stats 枠のルートが読んだ数字。
 * @param metric 推移に出す数。`resolveTrendMetric` で決めたもの。
 * @returns 大きな数字と、推移の見出しとグラフの形。
 */
export function statsTabView(
  tab: StatsTab,
  stats: Stats,
  metric: TrendMetricId,
): StatsTabView {
  return {
    tiles: TAB_METRICS[tab].map((id) => statTile(id, stats)),
    chartTitle: trendTitle(
      stats.series.by,
      factoryWideNote(metric, stats.scope),
    ),
    chart: trendModel(stats.series, stats.range.until, metric),
  };
}
