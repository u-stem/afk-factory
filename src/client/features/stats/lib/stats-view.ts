import {
  type Sparkline,
  sparklineOf,
} from "@/client/features/stats/lib/line-shape";
import {
  FINDING_OUTCOME_ROW_LABELS,
  REVIEW_ROW_LABELS,
  REVIEW_TILE_LABELS,
  reviewFindingRowLabel,
  reviewWithMustTileLabel,
} from "@/client/features/stats/lib/review-labels";
import { type ShareBar, shareBar } from "@/client/features/stats/lib/share-bar";
import {
  averageText,
  durationParts,
  durationText,
  NO_VALUE,
  ratioRowText,
  ratioTile,
  recordedCountValue,
  type StatValue,
  usdText,
  valueText,
} from "@/client/features/stats/lib/stat-format";
import {
  trendFormOf,
  type TrendMetricId,
  trendValues,
} from "@/client/features/stats/lib/stats-chart";
import type { Metrics, MetricsSeries } from "@/shared/api-types";
import { CLOSE_REASON_LABELS, CLOSE_REASONS } from "@/shared/close-reason-text";
import { FINDING_OUTCOMES } from "@/shared/finding-fix-text";
import {
  CLOSE_REASON_UNSET_LABEL,
  closeReasonRowLabel,
  FAILURE_COUNTS,
  FAILURE_TEXT,
  failureEmptyText,
  type FailureRow,
  INTERNAL_ERROR_OTHERS_ID,
  internalErrorRows,
  METRIC_LABELS,
  PRE_PR_AGREEMENT_ROWS,
  PRE_PR_FAILURE_REASONS,
  PRE_PR_REVIEW_METRIC_LABELS,
  PRE_PR_SKIP_REASONS,
  prePrReasonRowLabel,
  prePrReviewFindingLabel,
  prePrReviewWithMustLabel,
  recordingNote,
  REVIEW_METRIC_LABELS,
  stopReasonRows,
} from "@/shared/metrics-text";
import {
  mustDepthRows,
  REVIEW_FINDING_LABELS,
} from "@/shared/review-report-text";

/** 画面の上に大きく並べる数字1つ。選ぶと、その数の推移が下のグラフに出る。 */
export type StatTile = {
  /** 数の鍵。推移に出す数を選ぶ鍵と同じである。 */
  readonly id: TrendMetricId;
  readonly label: string;
  readonly value: StatValue;
  /** 値の下の小さな行。なければ undefined。 */
  readonly detail: string | undefined;
  /** 値の下に出す小さな推移。値のある区切りが2つに満たなければ undefined。 */
  readonly sparkline: Sparkline | undefined;
};

/**
 * 大きな数字の、読み上げの名前を作る。名前、値、小さな行を、空白でつなぐ。
 *
 * @param tile 大きな数字。
 * @returns 読み上げの名前。
 */
export function tileName(tile: StatTile): string {
  return [tile.label, valueText(tile.value), tile.detail]
    .filter((part) => part !== undefined)
    .join(" ");
}

// 数の鍵から、小さな推移を作る。棒にする数は棒、折れ線にする数は折れ線にする(`trendFormOf`)。
function sparklineFor(
  series: MetricsSeries,
  id: TrendMetricId,
): Sparkline | undefined {
  return sparklineOf(trendValues(series, id), trendFormOf(id));
}

/** 明細の1行。 */
type DetailRow = {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  /** 値の下に引く内訳の棒。同じ分母を分け合う3つ以上の行だけが持つ(`docs/ui/stats.md` の「内訳の棒」)。 */
  readonly bar?: ShareBar;
  /** 控えめに出す行(まとめた残り)か。棒の塗りを灰色にする。 */
  readonly subdued?: boolean;
};

/** 明細の、同じ種類の数字のまとまり。 */
export type DetailGroup = {
  readonly id: string;
  readonly title: string;
  readonly rows: readonly DetailRow[];
  /** 行がないときに、行の代わりに出す文。行があれば undefined。いつも行を残すまとまりは持たない。 */
  readonly emptyText?: string | undefined;
};

/** 明細の列。広い幅では、列を左から並べる。列の中は、まとまりを上から並べる。 */
export type DetailColumns = readonly (readonly DetailGroup[])[];

/**
 * 「PR」のタブの、画面の上に大きく並べる4つの数字を、並びの順に作る。
 *
 * 数字の意味と数え方は `docs/reference/metrics.md` にある。割合の見せ方は `ratioTile` が決める。
 *
 * @param metrics 期間の数字。
 * @param series 区切りごとの数字。値の下の小さな推移に使う。
 * @returns 4つの数字。
 */
export function pullRequestTiles(
  metrics: Metrics,
  series: MetricsSeries,
): readonly StatTile[] {
  const cost = metrics.costUsdPerMerge;
  return [
    {
      id: "mergedUntouched",
      label: METRIC_LABELS.mergedUntouched,
      // 分母は、人のコミットを数えられたマージと、閉じた PR である。数えられなかったマージを含まないので、「終わった PR」とは書かない。
      ...ratioTile(metrics.mergedUntouched, "PR"),
      sparkline: sparklineFor(series, "mergedUntouched"),
    },
    {
      id: "stoppedRuns",
      label: METRIC_LABELS.stoppedRuns,
      ...ratioTile(metrics.stoppedRuns, "実行"),
      sparkline: sparklineFor(series, "stoppedRuns"),
    },
    {
      id: "medianMsInReview",
      label: METRIC_LABELS.medianMsInReview,
      value: durationParts(metrics.medianMsInReview),
      detail: undefined,
      sparkline: sparklineFor(series, "medianMsInReview"),
    },
    {
      id: "costUsdPerMerge",
      label: METRIC_LABELS.costUsdPerMerge,
      value:
        cost === null ? NO_VALUE : [{ text: usdText(cost), kind: "amount" }],
      // 値が「—」の数字には、小さな行を付けない。
      detail: cost === null ? undefined : `マージ${metrics.mergedCount}件`,
      sparkline: sparklineFor(series, "costUsdPerMerge"),
    },
  ];
}

/**
 * 「レビュー」のタブの、画面の上に大きく並べる4つの数字を、並びの順に作る。
 *
 * 割合の分母は、指摘を数えたレビューである。レビューの回数より小さいことがあるので、明細の「指摘を数えたレビュー」の行が、その数を言う。
 * 小さな行は、「PR 8 / 12」と同じ形で、「レビュー 7 / 12」と書く。名前を短くして、狭い幅でも1行に収める。
 *
 * @param metrics 期間の数字。
 * @param series 区切りごとの数字。値の下の小さな推移に使う。
 * @returns 4つの数字。
 */
export function reviewTiles(
  metrics: Metrics,
  series: MetricsSeries,
): readonly StatTile[] {
  const { reviews } = metrics;
  const cost = reviews.costUsdPerReview;
  return [
    {
      id: "reviewCount",
      label: REVIEW_METRIC_LABELS.count,
      value: [{ text: String(reviews.count), kind: "amount" }],
      detail: undefined,
      sparkline: sparklineFor(series, "reviewCount"),
    },
    {
      id: "costUsdPerReview",
      label: REVIEW_METRIC_LABELS.costUsdPerReview,
      value:
        cost === null ? NO_VALUE : [{ text: usdText(cost), kind: "amount" }],
      detail: undefined,
      sparkline: sparklineFor(series, "costUsdPerReview"),
    },
    {
      id: "withoutFindings",
      label: REVIEW_TILE_LABELS.withoutFindings,
      ...ratioTile(reviews.withoutFindings, REVIEW_TILE_LABELS.ratioNoun),
      sparkline: sparklineFor(series, "withoutFindings"),
    },
    {
      id: "withMust",
      label: reviewWithMustTileLabel(),
      ...ratioTile(reviews.withMust, REVIEW_TILE_LABELS.ratioNoun),
      sparkline: sparklineFor(series, "withMust"),
    },
  ];
}

function row(
  id: string,
  label: string,
  value: string,
  bar?: ShareBar,
): DetailRow {
  return bar === undefined ? { id, label, value } : { id, label, value, bar };
}

// 閉じた PR の、理由ごとの数の行。数が 0 の理由は出さない。棒は、閉じた件数に対する割合である。
function closeReasonRows(metrics: Metrics): DetailRow[] {
  const counts = metrics.closeReasonCounts;
  const named = CLOSE_REASONS.map((reason) => ({
    id: `closeReason.${reason}`,
    label: CLOSE_REASON_LABELS[reason],
    count: counts[reason],
  }));
  return [
    ...named,
    {
      id: "closeReason.unset",
      label: CLOSE_REASON_UNSET_LABEL,
      count: counts.unset,
    },
  ]
    .filter((reason) => reason.count > 0)
    .map((reason) =>
      row(
        reason.id,
        closeReasonRowLabel(reason.label),
        String(reason.count),
        shareBar(reason.count, metrics.closedCount),
      ),
    );
}

// レビューの内訳、費用の内訳、時間の行。レビューがなくても、行は残す。
// レビューの回数と、1回あたりの費用は、大きな数字に出すので、ここには置かない。
function reviewRows(reviews: Metrics["reviews"]): DetailRow[] {
  return [
    row(
      "review.executedCount",
      REVIEW_ROW_LABELS.executedCount,
      String(reviews.executedCount),
    ),
    row(
      "review.readOnlyCount",
      REVIEW_ROW_LABELS.readOnlyCount,
      String(reviews.readOnlyCount),
    ),
    row(
      "review.costUsdPerExecutedReview",
      REVIEW_ROW_LABELS.costUsdPerExecutedReview,
      usdText(reviews.costUsdPerExecutedReview),
    ),
    row(
      "review.costUsdPerReadOnlyReview",
      REVIEW_ROW_LABELS.costUsdPerReadOnlyReview,
      usdText(reviews.costUsdPerReadOnlyReview),
    ),
    row(
      "review.activeMsPerReview",
      REVIEW_METRIC_LABELS.activeMsPerReview,
      durationText(reviews.activeMsPerReview),
    ),
  ];
}

type MustDepthSource = Pick<
  Metrics["reviews"],
  "mustDepthCounts" | "findingCounts"
>;

// `must` の件数の内訳の行。推測のままの指摘を、再現した指摘と同じ1件に見せないために、確かめた深さごとに分ける。
// 0件の深さも出し、まとまりの高さを一定にする。棒は、`must` の件数に対する割合である。
function mustDepthStatRows(
  key: string,
  prefix: string,
  { mustDepthCounts, findingCounts }: MustDepthSource,
): DetailRow[] {
  return mustDepthRows(mustDepthCounts, prefix !== "").map((depth) =>
    row(
      `${key}.must.${depth.key}`,
      `${prefix}${depth.label}の指摘`,
      String(depth.count),
      shareBar(depth.count, findingCounts.must),
    ),
  );
}

// 指摘の件数の行。印ごとの行は、0件でも4つとも出し、まとまりの高さを一定にする。
// 先頭の「指摘を数えたレビュー」は、大きな数字の2つの割合の分母である。報告が指摘を語れないレビューを除くので、レビューの回数より小さいことがある。
// 2つの割合は、大きな数字に出すので、ここには置かない。
// 印ごとの行の棒は、指摘の件数に対する割合である。
function findingRows(reviews: Metrics["reviews"]): DetailRow[] {
  return [
    row(
      "finding.base",
      REVIEW_ROW_LABELS.findingBase,
      String(reviews.withoutFindings.denominator),
    ),
    row(
      "finding.total",
      REVIEW_METRIC_LABELS.findingTotal,
      String(reviews.findingTotal),
    ),
    ...REVIEW_FINDING_LABELS.flatMap((label) => [
      row(
        `finding.${label}`,
        reviewFindingRowLabel(label),
        String(reviews.findingCounts[label]),
        shareBar(reviews.findingCounts[label], reviews.findingTotal),
      ),
      ...(label === "must" ? mustDepthStatRows("finding", "", reviews) : []),
    ]),
  ];
}

// 元のタスクに渡した指摘の結果の行。先頭は、結果の割合の分母になる、渡した指摘の件数である。
// 結果ごとの行は、分母に対する割合で書く(`ratioRowText`)。状態なしの行は、画面に出さない。渡した件数との差で分かる。
// 結果ごとの行の棒は、渡した件数に対する割合である。状態なしの分は、棒にならないので、棒の合計は溝に満たないことがある。
// 渡した指摘がなくても、行は残す。
function findingOutcomeRows(reviews: Metrics["reviews"]): DetailRow[] {
  const { handedOffCount, counts } = reviews.findingOutcomes;
  return [
    row(
      "findingOutcome.base",
      REVIEW_METRIC_LABELS.findingHandedOffCount,
      String(handedOffCount),
    ),
    ...FINDING_OUTCOMES.flatMap((outcome) =>
      outcome === "undetermined"
        ? []
        : [
            row(
              `findingOutcome.${outcome}`,
              FINDING_OUTCOME_ROW_LABELS[outcome],
              ratioRowText({
                numerator: counts[outcome],
                denominator: handedOffCount,
              }),
              shareBar(counts[outcome], handedOffCount),
            ),
          ],
    ),
  ];
}

// PR 前のレビューの、結果の行。理由ごとの行は、数が 0 でない理由だけを、結果の直後に並べる(閉じた理由の行と同じ)。
// 最後に、レビューした回の費用を置く。レビューがなければ「—」である。
function prePrReviewRows(prePr: Metrics["prePrReviews"]): DetailRow[] {
  const { outcomeCounts, failureReasonCounts, skipReasonCounts } = prePr;
  return [
    row(
      "prePr.reviewed",
      PRE_PR_REVIEW_METRIC_LABELS.reviewed,
      String(outcomeCounts.reviewed),
    ),
    row(
      "prePr.failed",
      PRE_PR_REVIEW_METRIC_LABELS.failed,
      String(outcomeCounts.failed),
    ),
    ...PRE_PR_FAILURE_REASONS.filter(
      (reason) => failureReasonCounts[reason] > 0,
    ).map((reason) =>
      row(
        `prePr.failure.${reason}`,
        prePrReasonRowLabel("failed", reason),
        String(failureReasonCounts[reason]),
      ),
    ),
    row(
      "prePr.skipped",
      PRE_PR_REVIEW_METRIC_LABELS.skipped,
      String(outcomeCounts.skipped),
    ),
    ...PRE_PR_SKIP_REASONS.filter((reason) => skipReasonCounts[reason] > 0).map(
      (reason) =>
        row(
          `prePr.skip.${reason}`,
          prePrReasonRowLabel("skipped", reason),
          String(skipReasonCounts[reason]),
        ),
    ),
    row(
      "prePr.costUsdPerReview",
      PRE_PR_REVIEW_METRIC_LABELS.costUsdPerReview,
      usdText(prePr.costUsdPerReview),
    ),
  ];
}

// PR 前のレビューの指摘の行。先頭は、2つの割合の分母になる、指摘を数えたレビューの数である。
// 印ごとの行は、0件でも4つとも出し、まとまりの高さを一定にする。棒は、PR 前のレビューの指摘の件数に対する割合である。
function prePrFindingRows(prePr: Metrics["prePrReviews"]): DetailRow[] {
  return [
    row(
      "prePr.finding.base",
      PRE_PR_REVIEW_METRIC_LABELS.findingBase,
      String(prePr.withMust.denominator),
    ),
    row(
      "prePr.finding.withoutFindings",
      PRE_PR_REVIEW_METRIC_LABELS.withoutFindings,
      ratioRowText(prePr.withoutFindings),
    ),
    row(
      "prePr.finding.withMust",
      prePrReviewWithMustLabel(),
      ratioRowText(prePr.withMust),
    ),
    ...REVIEW_FINDING_LABELS.flatMap((label) => [
      row(
        `prePr.finding.${label}`,
        prePrReviewFindingLabel(label),
        String(prePr.findingCounts[label]),
        shareBar(prePr.findingCounts[label], prePr.findingTotal),
      ),
      ...(label === "must"
        ? mustDepthStatRows("prePr.finding", "PR 前の ", prePr)
        : []),
    ]),
  ];
}

// PR 前と PR 後のレビューの突き合わせの行。先頭は、数えた組の数で、4つの行は、その数を分母にした割合で書く(`ratioRowText`)。
// 4つの行の棒は、組の数に対する割合である。
// 組がなくても、行は残す。
function prePrAgreementRows(prePr: Metrics["prePrReviews"]): DetailRow[] {
  const { agreement } = prePr;
  return [
    row(
      "prePr.agreement.pairCount",
      PRE_PR_REVIEW_METRIC_LABELS.pairCount,
      String(agreement.pairCount),
    ),
    ...PRE_PR_AGREEMENT_ROWS.map(({ cell, label }) =>
      row(
        `prePr.agreement.${cell}`,
        label,
        ratioRowText({
          numerator: agreement[cell],
          denominator: agreement.pairCount,
        }),
        shareBar(agreement[cell], agreement.pairCount),
      ),
    ),
  ];
}

/**
 * 「PR」のタブの明細を、2つの列に分けて作る。上の4つの数字に出さない数字が並ぶ。
 *
 * 左の列は「PR」、右の列は「マージの後」と「流れ」である。
 * 閉じた理由ごとの行は、閉じた PR があるときだけ、数が 0 でない理由の分を、閉じた件数の直後に並べる。
 *
 * @param metrics 期間の数字。
 * @returns 左の列と右の列。
 */
export function pullRequestDetails(metrics: Metrics): DetailColumns {
  return [
    [
      {
        id: "pullRequests",
        title: "PR",
        rows: [
          row(
            "pullRequestCount",
            METRIC_LABELS.pullRequestCount,
            String(metrics.pullRequestCount),
          ),
          row(
            "mergedCount",
            METRIC_LABELS.mergedCount,
            String(metrics.mergedCount),
          ),
          row(
            "mergedWithoutHumanCommits",
            METRIC_LABELS.mergedWithoutHumanCommits,
            ratioRowText(metrics.mergedWithoutHumanCommits),
          ),
          row(
            "closedCount",
            METRIC_LABELS.closedCount,
            String(metrics.closedCount),
          ),
          ...(metrics.closedCount > 0 ? closeReasonRows(metrics) : []),
        ],
      },
    ],
    [
      {
        id: "afterMerge",
        title: "マージの後",
        rows: [
          row(
            "postMergeCiFailures",
            METRIC_LABELS.postMergeCiFailures,
            ratioRowText(metrics.postMergeCiFailures),
          ),
          row(
            "laterDefects",
            METRIC_LABELS.laterDefects,
            ratioRowText(metrics.laterDefects),
          ),
        ],
      },
      {
        id: "flow",
        title: "流れ",
        rows: [
          row(
            "medianMsToPullRequest",
            METRIC_LABELS.medianMsToPullRequest,
            durationText(metrics.medianMsToPullRequest),
          ),
          row(
            "averageFixCount",
            METRIC_LABELS.averageFixCount,
            averageText(metrics.averageFixCount),
          ),
          row(
            "retryCount",
            METRIC_LABELS.retryCount,
            String(metrics.retryCount),
          ),
          row(
            "activeMsPerMerge",
            METRIC_LABELS.activeMsPerMerge,
            durationText(metrics.activeMsPerMerge),
          ),
        ],
      },
    ],
  ];
}

/**
 * 「レビュー」のタブの明細を、2つの列に分けて作る。上の4つの数字に出さない数字が並ぶ。
 *
 * 左の列は「レビュー」と「指摘の結果」と「PR 前のレビュー」、右の列は「指摘」と「PR 前のレビューの指摘」と「PR 前と PR 後の突き合わせ」である。
 * 「指摘の結果」は、元のタスクに渡した指摘のその後で、割合の分母は渡した指摘の件数である。
 * 「PR 前のレビュー」の3つのまとまりは、PR 前のレビューを一度も記録していない期間も、行を残す。理由ごとの行だけは、数が 0 でない理由に限る。
 * レビューがなくても、行をすべて残す。
 *
 * @param metrics 期間の数字。
 * @returns 左の列と右の列。
 */
export function reviewDetails(metrics: Metrics): DetailColumns {
  return [
    [
      { id: "reviews", title: "レビュー", rows: reviewRows(metrics.reviews) },
      {
        id: "findingOutcomes",
        title: "指摘の結果",
        rows: findingOutcomeRows(metrics.reviews),
      },
      {
        id: "prePrReviews",
        title: "PR 前のレビュー",
        rows: prePrReviewRows(metrics.prePrReviews),
      },
    ],
    [
      { id: "findings", title: "指摘", rows: findingRows(metrics.reviews) },
      {
        id: "prePrFindings",
        title: "PR 前のレビューの指摘",
        rows: prePrFindingRows(metrics.prePrReviews),
      },
      {
        id: "prePrAgreement",
        title: "PR 前と PR 後の突き合わせ",
        rows: prePrAgreementRows(metrics.prePrReviews),
      },
    ],
  ];
}

/**
 * 「失敗」のタブの、画面の上に大きく並べる3つの数字を、並びの順に作る。
 *
 * 名前と値の書き方は、`afkctl metrics` と同じ関数が決める(`FAILURE_COUNTS`、`recordedCountParts`、`recordingNote`)。
 *
 * @param metrics 期間の数字。
 * @param series 区切りごとの数字。値の下の小さな推移に使う。
 * @param now 今の時刻。日付に年を書くかを決める。
 * @returns 3つの数字。
 */
export function failureTiles(
  metrics: Metrics,
  series: MetricsSeries,
  now: Date,
): readonly StatTile[] {
  return Object.values(FAILURE_COUNTS).map(({ id, label, of }) => {
    const recorded = of(metrics);
    return {
      id,
      label,
      value: recordedCountValue(recorded),
      detail: recordingNote(recorded, now),
      sparkline: sparklineFor(series, id),
    };
  });
}

// 失敗の内訳の行。棒は、内訳の全体の件数に対する割合である。上位に入らなかった内部エラーをまとめた行は、控えめに出す。
function failureRows(
  key: string,
  rows: readonly FailureRow[],
  total: number,
): DetailRow[] {
  return rows.map(({ id, label, count }) => ({
    ...row(`${key}.${id}`, label, `${count}件`, shareBar(count, total)),
    subdued: id === INTERNAL_ERROR_OTHERS_ID,
  }));
}

/**
 * 「失敗」のタブの明細を、2つの列に分けて作る。
 *
 * 左の列は、作業の失敗か停止の理由、右の列は、内部エラーの場所と種類である。どちらも多い順に並べる。
 * 数えたものがない期間は、行の代わりに1文を出す。
 *
 * @param metrics 期間の数字。
 * @param now 今の時刻。日付に年を書くかを決める。
 * @returns 左の列と右の列。
 */
export function failureDetails(metrics: Metrics, now: Date): DetailColumns {
  const { stoppedRunCount, internalErrors } = FAILURE_COUNTS;
  const stopped = stoppedRunCount.of(metrics);
  const errors = internalErrors.of(metrics);
  const reasons = stopReasonRows(metrics.stopReasons.counts);
  const errorRows = internalErrorRows(metrics.internalErrorGroups);
  return [
    [
      {
        id: "stopReasons",
        title: FAILURE_TEXT.stopReasons,
        ...(reasons.length === 0
          ? {
              rows: [],
              emptyText: failureEmptyText(stoppedRunCount.label, stopped, now),
            }
          : {
              rows: [
                ...failureRows(
                  "stopReason",
                  reasons,
                  metrics.stoppedRuns.numerator,
                ),
                row(
                  "stopReason.awaitedInput",
                  FAILURE_TEXT.awaitedInput,
                  `${metrics.stopReasons.awaitedInputCount}件`,
                ),
              ],
            }),
      },
    ],
    [
      {
        id: "internalErrorGroups",
        title: FAILURE_TEXT.internalErrorGroups,
        ...(errorRows.length === 0
          ? {
              rows: [],
              emptyText: failureEmptyText(internalErrors.label, errors, now),
            }
          : {
              rows: failureRows(
                "internalError",
                errorRows,
                errorRows.reduce((sum, { count }) => sum + count, 0),
              ),
            }),
      },
    ],
  ];
}
