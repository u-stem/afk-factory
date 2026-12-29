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
  shortUsdText,
  type StatValue,
  usdText,
  valueText,
} from "@/client/features/stats/lib/stat-format";
import { STAT_LABELS } from "@/client/features/stats/lib/stat-labels";
import {
  trendFormOf,
  type TrendMetricId,
  trendValues,
} from "@/client/features/stats/lib/stats-chart";
import type { Metrics, MetricsSeries } from "@/shared/api-types";
import { jstDayStart } from "@/shared/calendar-day";
import { CLOSE_REASON_LABELS, CLOSE_REASONS } from "@/shared/close-reason-text";
import { FINDING_OUTCOMES } from "@/shared/finding-fix-text";
import {
  CLOSE_REASON_UNSET_LABEL,
  closeReasonRowLabel,
  FAILURE_COUNTS,
  FAILURE_TEXT,
  type FailureCountDef,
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
  SPENDING_KEYS,
  SPENDING_TEXT,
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
export type DetailRow = {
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

/** 大きな数字を作る材料。 */
type TileSource = {
  readonly metrics: Metrics;
  /** 区切りごとの数字。古い順。 */
  readonly series: MetricsSeries;
};

type TileText = Pick<StatTile, "label" | "value" | "detail">;

function countTile(label: string, count: number, detail?: string): TileText {
  return { label, value: [{ text: String(count), kind: "amount" }], detail };
}

// 値が「—」の数字には、小さな行を付けない。
function usdTile(label: string, usd: number | null, detail?: string): TileText {
  return usd === null
    ? { label, value: NO_VALUE, detail: undefined }
    : { label, value: [{ text: shortUsdText(usd), kind: "amount" }], detail };
}

function failureTile(
  { label, of }: FailureCountDef,
  metrics: Metrics,
  now: Date,
): TileText {
  const recorded = of(metrics);
  return {
    label,
    value: recordedCountValue(recorded),
    detail: recordingNote(recorded, now),
  };
}

const DAY_MS = 24 * 60 * 60_000;

// 期間の1日あたりの費用。日数は、最初の区切りの始まりから、最後の区切りの終わりまでで、費用のない日も数える。
function costPerDayText({ metrics, series }: TileSource): string | undefined {
  const first = series.buckets[0];
  const last = series.buckets.at(-1);
  if (first === undefined || last === undefined) return undefined;
  const span =
    jstDayStart(last.until).getTime() - jstDayStart(first.since).getTime();
  const days = span / DAY_MS + 1;
  return `1日あたり ${shortUsdText(metrics.spending.totalUsd / days)}`;
}

// 数の鍵ごとの、名前、値、小さな行。
const TILE_TEXTS: Readonly<
  Record<TrendMetricId, (source: TileSource, now: Date) => TileText>
> = {
  mergedCount: ({ metrics }) =>
    countTile(
      STAT_LABELS.mergedCount,
      metrics.mergedCount,
      `${STAT_LABELS.closedCount} ${metrics.closedCount}`,
    ),
  // 分母は、人のコミットを数えられたマージと、閉じた PR である。数えられなかったマージを含まないので、「終わった PR」とは書かない。
  mergedUntouched: ({ metrics }) => ({
    label: METRIC_LABELS.mergedUntouched,
    ...ratioTile(metrics.mergedUntouched, "PR"),
  }),
  laterDefects: ({ metrics }) => ({
    label: STAT_LABELS.laterDefects,
    ...ratioTile(metrics.laterDefects, "PR"),
  }),
  totalCost: (source) =>
    usdTile(
      SPENDING_TEXT.total,
      source.metrics.spending.totalUsd,
      costPerDayText(source),
    ),
  costUsdPerMerge: ({ metrics }) =>
    usdTile(
      METRIC_LABELS.costUsdPerMerge,
      metrics.costUsdPerMerge,
      `マージ${metrics.mergedCount}件`,
    ),
  costUsdPerReview: ({ metrics }) =>
    usdTile(
      REVIEW_METRIC_LABELS.costUsdPerReview,
      metrics.reviews.costUsdPerReview,
    ),
  reviewCount: ({ metrics }) =>
    countTile(REVIEW_METRIC_LABELS.count, metrics.reviews.count),
  // 2つの割合の分母は、指摘を数えたレビューである。レビューの回数より小さいことがあるので、明細の「指摘を数えたレビュー」の行が、その数を言う。
  withoutFindings: ({ metrics }) => ({
    label: REVIEW_TILE_LABELS.withoutFindings,
    ...ratioTile(metrics.reviews.withoutFindings, REVIEW_TILE_LABELS.ratioNoun),
  }),
  withMust: ({ metrics }) => ({
    label: reviewWithMustTileLabel(),
    ...ratioTile(metrics.reviews.withMust, REVIEW_TILE_LABELS.ratioNoun),
  }),
  stoppedRuns: ({ metrics }) => ({
    label: STAT_LABELS.stoppedRuns,
    ...ratioTile(metrics.stoppedRuns, "実行"),
  }),
  internalErrors: ({ metrics }, now) =>
    failureTile(FAILURE_COUNTS.internalErrors, metrics, now),
  unexpectedStops: ({ metrics }, now) =>
    failureTile(FAILURE_COUNTS.unexpectedStops, metrics, now),
  medianMsInReview: ({ metrics }) => ({
    label: METRIC_LABELS.medianMsInReview,
    value: durationParts(metrics.medianMsInReview),
    detail: undefined,
  }),
};

/**
 * 画面の上に大きく並べる数字を1つ作る。
 *
 * 数字の意味と数え方は `docs/reference/metrics.md` にある。割合の見せ方は `ratioTile` が決める。
 * 名前と小さな行は、狭い幅でも1行に収まる長さにする。
 *
 * @param id 数の鍵。
 * @param source 期間の数字と、区切りごとの数字。後ろは、値の下の小さな推移に使う。
 * @param now 今の時刻。日付に年を書くかを決める。
 * @returns 大きな数字。
 */
export function statTile(
  id: TrendMetricId,
  source: TileSource,
  now: Date,
): StatTile {
  return {
    id,
    ...TILE_TEXTS[id](source, now),
    sparkline: sparklineFor(source.series, id),
  };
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

// レビューの内訳と、時間の行。レビューがなくても、行は残す。
// レビューの回数は、大きな数字に出すので、ここには置かない。費用は、「費用」のタブが出す。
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
// 1回あたりの費用は、「費用」のタブが出す。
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

// 終わった PR の件数と、その内訳の行。閉じた理由ごとの行は、閉じた PR があるときだけ、数が 0 でない理由の分を、閉じた件数の直後に並べる。
function pullRequestRows(metrics: Metrics): DetailRow[] {
  return [
    row(
      "pullRequestCount",
      METRIC_LABELS.pullRequestCount,
      String(metrics.pullRequestCount),
    ),
    row("mergedCount", METRIC_LABELS.mergedCount, String(metrics.mergedCount)),
    row(
      "mergedWithoutHumanCommits",
      METRIC_LABELS.mergedWithoutHumanCommits,
      ratioRowText(metrics.mergedWithoutHumanCommits),
    ),
    row("closedCount", METRIC_LABELS.closedCount, String(metrics.closedCount)),
    ...(metrics.closedCount > 0 ? closeReasonRows(metrics) : []),
  ];
}

/**
 * 「品質」のタブの明細を、2つの列に分けて作る。上の大きな数字に出さない数字が並ぶ。
 *
 * 左の列は、PR とレビューの数と、渡した指摘のその後である。右の列は、マージの後と、レビューが見つけた指摘である。
 * 「指摘の結果」は、元のタスクに渡した指摘のその後で、割合の分母は渡した指摘の件数である。
 * 「PR 前のレビュー」の3つのまとまりは、PR 前のレビューを一度も記録していない期間も、行を残す。理由ごとの行だけは、数が 0 でない理由に限る。
 * レビューがなくても、行をすべて残す。
 *
 * @param metrics 期間の数字。
 * @returns 左の列と右の列。
 */
export function qualityDetails(metrics: Metrics): DetailColumns {
  return [
    [
      { id: "pullRequests", title: "PR", rows: pullRequestRows(metrics) },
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
      {
        id: "afterMerge",
        title: "マージの後",
        rows: [
          row(
            "postMergeCiFailures",
            METRIC_LABELS.postMergeCiFailures,
            ratioRowText(metrics.postMergeCiFailures),
          ),
        ],
      },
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
 * 「費用」のタブの明細を、2つの列に分けて作る。
 *
 * 左の列は、費用の合計を作業の種類で分けたもの、右の列は、レビューの種類ごとの、1回あたりの費用である。
 * 使わなかった種類も、行を残す。左の行の棒は、合計に対する割合である。
 *
 * @param metrics 期間の数字。
 * @returns 左の列と右の列。
 */
export function costDetails(metrics: Metrics): DetailColumns {
  const { spending, reviews, prePrReviews } = metrics;
  return [
    [
      {
        id: "spending",
        title: "作業の種類ごとの費用",
        rows: SPENDING_KEYS.map((key) =>
          row(
            `spending.${key}`,
            SPENDING_TEXT.byWork[key],
            usdText(spending.byWork[key]),
            shareBar(spending.byWork[key], spending.totalUsd),
          ),
        ),
      },
    ],
    [
      {
        id: "costPerReview",
        title: "1回あたりの費用",
        rows: [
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
            "prePr.costUsdPerReview",
            PRE_PR_REVIEW_METRIC_LABELS.costUsdPerReview,
            usdText(prePrReviews.costUsdPerReview),
          ),
        ],
      },
    ],
  ];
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

// タスクの登録から PR までの流れの行。どこで時間と手間がかかったかを見せる。
function flowRows(metrics: Metrics): DetailRow[] {
  return [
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
    row("retryCount", METRIC_LABELS.retryCount, String(metrics.retryCount)),
    row(
      "activeMsPerMerge",
      METRIC_LABELS.activeMsPerMerge,
      durationText(metrics.activeMsPerMerge),
    ),
  ];
}

/**
 * 「失敗」のタブの明細を、2つの列に分けて作る。
 *
 * 左の列は、作業の失敗か停止の理由と、PR までの流れ、右の列は、内部エラーの場所と種類である。理由と種類は、多い順に並べる。
 * 数えたものがない期間は、理由と種類の行の代わりに1文を出す。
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
      { id: "flow", title: "流れ", rows: flowRows(metrics) },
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
