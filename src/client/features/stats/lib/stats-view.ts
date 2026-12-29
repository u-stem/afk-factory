import {
  type Sparkline,
  sparklineOf,
} from "@/client/features/stats/lib/line-shape";
import {
  REVIEW_ROW_LABELS,
  REVIEW_TILE_LABELS,
  reviewWithMustTileLabel,
} from "@/client/features/stats/lib/review-labels";
import { type ShareBar, shareBar } from "@/client/features/stats/lib/share-bar";
import {
  averageText,
  durationParts,
  durationText,
  NO_VALUE,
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
import {
  FAILURE_COUNTS,
  FAILURE_TEXT,
  type FailureCountDef,
  failureEmptyText,
  type FailureRow,
  INTERNAL_ERROR_OTHERS_ID,
  internalErrorRows,
  METRIC_LABELS,
  PRE_PR_REVIEW_METRIC_LABELS,
  recordingNote,
  REVIEW_METRIC_LABELS,
  SPENDING_KEYS,
  SPENDING_TEXT,
  stopReasonRows,
} from "@/shared/metrics-text";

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
  readonly bar?: ShareBar | undefined;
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
  postMergeCiFailures: ({ metrics }) => ({
    label: STAT_LABELS.postMergeCiFailures,
    ...ratioTile(metrics.postMergeCiFailures, "PR"),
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
  // 2つの割合の分母は、指摘を数えたレビューである。レビューの回数より小さいことがある。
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
