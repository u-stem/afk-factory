import { reviewWithMustTileLabel } from "@/client/features/stats/lib/review-labels";
import { shareBar } from "@/client/features/stats/lib/share-bar";
import {
  ratioBar,
  ratioRowText,
  ratioShortText,
  recordedCountValue,
  shortUsdText,
  valueText,
  withNote,
} from "@/client/features/stats/lib/stat-format";
import { STAT_LABELS } from "@/client/features/stats/lib/stat-labels";
import {
  factoryWideNote,
  type StatsScope,
} from "@/client/features/stats/lib/stats-scope";
import type { BoxedRow } from "@/client/features/stats/lib/stats-view";
import type { STATS_TAB_PATHS } from "@/client/lib/stats-path";
import type { Metrics } from "@/shared/api-types";
import {
  CHANGE_SIZE_LABELS,
  FAILURE_COUNTS,
  FAILURE_TEXT,
  SPENDING_TEXT,
} from "@/shared/metrics-text";

/** 「概要」のタブに並べる、ほかのタブの要点。 */
export type OverviewSummary = {
  /** 詳しい数字があるタブ。 */
  readonly tab: Exclude<keyof typeof STATS_TAB_PATHS, "overview">;
  readonly title: string;
  readonly rows: readonly BoxedRow[];
};

type Ratio = Metrics["laterDefects"];

// 要点1行の決まり。名前と棒の有無は、数字を読む前から決まっている。
type RowDef = Pick<BoxedRow, "id" | "label" | "holdsValueWidth"> & {
  /** 棒を引くか。棒の長さは、`read` が決める。 */
  readonly hasBar: boolean;
  readonly read: (metrics: Metrics) => Pick<BoxedRow, "value" | "bar">;
};

type SummaryDef = Pick<OverviewSummary, "tab" | "title"> & {
  readonly rows: readonly RowDef[];
};

function addRatios(ratios: readonly Ratio[]): Ratio {
  return {
    numerator: ratios.reduce((sum, ratio) => sum + ratio.numerator, 0),
    denominator: ratios.reduce((sum, ratio) => sum + ratio.denominator, 0),
  };
}

// 割合の行。名前が長いので、割合だけを書く。数は、詳しいタブが出す。
function shareRow(
  id: string,
  label: string,
  ratioOf: (metrics: Metrics) => Ratio,
): RowDef {
  return {
    id,
    label,
    hasBar: true,
    read: (metrics) => {
      const ratio = ratioOf(metrics);
      return { value: ratioShortText(ratio), bar: ratioBar(ratio) };
    },
  };
}

// 後からの不具合は、変更の大きさで2つに分ける。大きい変更に偏るかどうかが、変更を分けるかの判断になるため。
// 大きさの記録がない PR は、どちらにも数えない。
const QUALITY_ROWS: readonly RowDef[] = [
  shareRow(
    "laterDefects.large",
    `${STAT_LABELS.laterDefects}（${CHANGE_SIZE_LABELS["500_or_more"]}）`,
    ({ byChange }) => byChange.pullRequests.bySize["500_or_more"].laterDefects,
  ),
  shareRow(
    "laterDefects.small",
    `${STAT_LABELS.laterDefects}（500行未満）`,
    ({ byChange: { pullRequests } }) =>
      addRatios([
        pullRequests.bySize.under_50.laterDefects,
        pullRequests.bySize["50_to_199"].laterDefects,
        pullRequests.bySize["200_to_499"].laterDefects,
      ]),
  ),
  shareRow(
    "withMust",
    reviewWithMustTileLabel(),
    ({ reviews }) => reviews.withMust,
  ),
];

// 費用の行。棒は、費用の合計に対する割合である。
function costRow(
  id: string,
  label: string,
  usdOf: (byWork: Metrics["spending"]["byWork"]) => number,
): RowDef {
  return {
    id: `spending.${id}`,
    label,
    hasBar: true,
    read: ({ spending: { byWork, totalUsd } }) => {
      const usd = usdOf(byWork);
      return { value: shortUsdText(usd), bar: shareBar(usd, totalUsd) };
    },
  };
}

const WORK = SPENDING_TEXT.byWork;

// 調査は額が小さく、監査も調べる作業なので、1行にまとめる。
const COST_ROWS: readonly RowDef[] = [
  costRow("implementation", WORK.implementation, (usd) => usd.implementation),
  costRow("review", WORK.review, (usd) => usd.review),
  costRow(
    "inquiry",
    `${WORK.investigation}と${WORK.audit}`,
    (usd) => usd.investigation + usd.audit,
  ),
];

// 絞り込みの効かない件数は、行の名前で、全体の数字と伝える。
const failureRows = (scope: StatsScope): readonly RowDef[] => [
  {
    id: "stoppedRuns",
    label: STAT_LABELS.stoppedRuns,
    hasBar: true,
    read: ({ stoppedRuns }) => ({
      value: ratioRowText(stoppedRuns),
      bar: ratioBar(stoppedRuns),
    }),
  },
  ...[FAILURE_COUNTS.internalErrors, FAILURE_COUNTS.unexpectedStops].map(
    ({ id, label, of }): RowDef => {
      const note = factoryWideNote(id, scope);
      return {
        id,
        label: withNote(label, note),
        holdsValueWidth: note !== undefined,
        hasBar: false,
        read: (metrics) => ({
          value: valueText(recordedCountValue(of(metrics))),
        }),
      };
    },
  ),
];

/**
 * 「概要」のタブに並べる要点の、名前と行。数字は持たない。数字を待つ間の骨組みも、これを出す。
 *
 * タブの並びの順に並べる。要点は、次に何を見るかを決めるための数字だけにする。
 *
 * @param scope 絞り込み。絞り込みの効かない行の名前に、そのことを添えるかを決める。
 */
export function overviewOutline(scope: StatsScope): readonly SummaryDef[] {
  return [
    { tab: "quality", title: "品質", rows: QUALITY_ROWS },
    { tab: "costs", title: SPENDING_TEXT.title, rows: COST_ROWS },
    { tab: "failures", title: FAILURE_TEXT.title, rows: failureRows(scope) },
  ];
}

/**
 * 「概要」のタブに並べる、ほかのタブの要点を作る。並びは `overviewOutline` と同じで、数えたものがなくても、行は残す。
 *
 * @param metrics 期間の数字。
 * @param scope 数字と一緒に届いた絞り込み。
 * @returns 「品質」「費用」「失敗」の要点。
 */
export function overviewSummaries(
  metrics: Metrics,
  scope: StatsScope,
): readonly OverviewSummary[] {
  return overviewOutline(scope).map(({ tab, title, rows }) => ({
    tab,
    title,
    rows: rows.map(({ id, label, holdsValueWidth = false, read }) => ({
      id,
      label,
      holdsValueWidth,
      ...read(metrics),
    })),
  }));
}
