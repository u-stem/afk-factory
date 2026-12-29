import { reviewWithMustTileLabel } from "@/client/features/stats/lib/review-labels";
import { shareBar } from "@/client/features/stats/lib/share-bar";
import {
  ratioRowText,
  ratioShortText,
  shortUsdText,
} from "@/client/features/stats/lib/stat-format";
import { STAT_LABELS } from "@/client/features/stats/lib/stat-labels";
import type { DetailRow } from "@/client/features/stats/lib/stats-view";
import type { STATS_TAB_PATHS } from "@/client/lib/stats-path";
import type { Metrics } from "@/shared/api-types";
import {
  CHANGE_SIZE_LABELS,
  FAILURE_COUNTS,
  FAILURE_TEXT,
  recordedCountText,
  SPENDING_TEXT,
} from "@/shared/metrics-text";

/** 「概要」のタブに並べる、ほかのタブの要点。 */
export type OverviewSummary = {
  /** 詳しい数字があるタブ。 */
  readonly tab: Exclude<keyof typeof STATS_TAB_PATHS, "overview">;
  readonly title: string;
  readonly rows: readonly DetailRow[];
};

type Ratio = Metrics["laterDefects"];

function addRatios(ratios: readonly Ratio[]): Ratio {
  return {
    numerator: ratios.reduce((sum, ratio) => sum + ratio.numerator, 0),
    denominator: ratios.reduce((sum, ratio) => sum + ratio.denominator, 0),
  };
}

// 割合の行。名前が長いので、割合だけを書く。数は、詳しいタブが出す。
function shareRow(id: string, label: string, ratio: Ratio): DetailRow {
  return {
    id,
    label,
    value: ratioShortText(ratio),
    bar: shareBar(ratio.numerator, ratio.denominator),
  };
}

// 後からの不具合は、変更の大きさで2つに分ける。大きい変更に偏るかどうかが、変更を分けるかの判断になるため。
// 大きさの記録がない PR は、どちらにも数えない。
function qualityRows(metrics: Metrics): readonly DetailRow[] {
  const { bySize } = metrics.byChange.pullRequests;
  return [
    shareRow(
      "laterDefects.large",
      `${STAT_LABELS.laterDefects}（${CHANGE_SIZE_LABELS["500_or_more"]}）`,
      bySize["500_or_more"].laterDefects,
    ),
    shareRow(
      "laterDefects.small",
      `${STAT_LABELS.laterDefects}（500行未満）`,
      addRatios([
        bySize.under_50.laterDefects,
        bySize["50_to_199"].laterDefects,
        bySize["200_to_499"].laterDefects,
      ]),
    ),
    shareRow("withMust", reviewWithMustTileLabel(), metrics.reviews.withMust),
  ];
}

// 調査は額が小さく、監査も調べる作業なので、1行にまとめる。
function costRows({ spending }: Metrics): readonly DetailRow[] {
  const { byWork, totalUsd } = spending;
  const names = SPENDING_TEXT.byWork;
  return [
    {
      id: "implementation",
      label: names.implementation,
      usd: byWork.implementation,
    },
    { id: "review", label: names.review, usd: byWork.review },
    {
      id: "inquiry",
      label: `${names.investigation}と${names.audit}`,
      usd: byWork.investigation + byWork.audit,
    },
  ].map(({ id, label, usd }) => ({
    id: `spending.${id}`,
    label,
    value: shortUsdText(usd),
    bar: shareBar(usd, totalUsd),
  }));
}

function failureRows(metrics: Metrics): readonly DetailRow[] {
  const { stoppedRuns } = metrics;
  return [
    {
      id: "stoppedRuns",
      label: STAT_LABELS.stoppedRuns,
      value: ratioRowText(stoppedRuns),
      bar: shareBar(stoppedRuns.numerator, stoppedRuns.denominator),
    },
    ...[FAILURE_COUNTS.internalErrors, FAILURE_COUNTS.unexpectedStops].map(
      ({ id, label, of }) => ({
        id,
        label,
        value: recordedCountText(of(metrics)),
      }),
    ),
  ];
}

/**
 * 「概要」のタブに並べる、ほかのタブの要点を作る。タブの並びの順に並べる。
 *
 * 要点は、次に何を見るかを決めるための数字だけにする。数えたものがなくても、行は残す。
 *
 * @param metrics 期間の数字。
 * @returns 「品質」「費用」「失敗」の要点。
 */
export function overviewSummaries(
  metrics: Metrics,
): readonly OverviewSummary[] {
  return [
    { tab: "quality", title: "品質", rows: qualityRows(metrics) },
    { tab: "costs", title: SPENDING_TEXT.title, rows: costRows(metrics) },
    { tab: "failures", title: FAILURE_TEXT.title, rows: failureRows(metrics) },
  ];
}
