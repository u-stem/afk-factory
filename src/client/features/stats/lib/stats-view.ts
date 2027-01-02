import {
  type Sparkline,
  sparklineOf,
} from "@/client/features/stats/lib/line-shape";
import {
  REVIEW_TILE_LABELS,
  reviewWithMustTileLabel,
} from "@/client/features/stats/lib/review-labels";
import type { ShareBar } from "@/client/features/stats/lib/share-bar";
import {
  durationParts,
  NO_VALUE,
  ratioTile,
  recordedCountValue,
  shortUsdText,
  type StatValue,
  valueText,
} from "@/client/features/stats/lib/stat-format";
import { STAT_LABELS } from "@/client/features/stats/lib/stat-labels";
import {
  trendFormOf,
  type TrendMetricId,
  trendValues,
} from "@/client/features/stats/lib/stats-chart";
import {
  factoryWideNote,
  type StatsScope,
} from "@/client/features/stats/lib/stats-scope";
import type { Metrics, MetricsSeries } from "@/shared/api-types";
import { jstDayStart } from "@/shared/calendar-day";
import {
  FAILURE_COUNTS,
  type FailureCountDef,
  METRIC_LABELS,
  REVIEW_METRIC_LABELS,
  SPENDING_TEXT,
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

/** 箱に収めた、名前と値の1行(`BoxedRows`)。 */
export type BoxedRow = {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  /** 値の横に、小さく添える文字(割合か回数)。なければ undefined。 */
  readonly note?: string | undefined;
  /** 文字の下に引く棒(`docs/ui/stats.md` の「内訳の棒」)。引かなければ undefined。 */
  readonly bar?: ShareBar | undefined;
  /** 控えめに出す行(まとめた残り)か。棒の塗りを灰色にする。 */
  readonly subdued?: boolean;
  /** 値の場所に、読み込む間と同じ最小の幅を取る行か。名前が長く、値の幅しだいで折り返しが変わる行に付ける。 */
  readonly holdsValueWidth?: boolean;
};

/** 大きな数字を作る材料。 */
type TileSource = {
  readonly metrics: Metrics;
  /** 区切りごとの数字。古い順。 */
  readonly series: MetricsSeries;
  /** 数字と一緒に届いた絞り込み。 */
  readonly scope: StatsScope;
};

type TileText = Pick<StatTile, "value" | "detail">;

function countTile(count: number, detail?: string): TileText {
  return { value: [{ text: String(count), kind: "amount" }], detail };
}

// 値が「—」の数字には、小さな行を付けない。
function usdTile(usd: number | null, detail?: string): TileText {
  return usd === null
    ? { value: NO_VALUE, detail: undefined }
    : { value: [{ text: shortUsdText(usd), kind: "amount" }], detail };
}

// 記録がなくても、全体の数字であることは書く。選んだプロダクトに記録がないように読めるため。
function failureTile(
  { id, of }: FailureCountDef & { readonly id: TrendMetricId },
  { metrics, scope }: TileSource,
): TileText {
  return {
    value: recordedCountValue(of(metrics)),
    detail: factoryWideNote(id, scope),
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

/** 大きな数字の名前。数字を待つ間の骨組みも、同じ名前を出す。 */
export const TILE_LABELS: Readonly<Record<TrendMetricId, string>> = {
  mergedCount: STAT_LABELS.mergedCount,
  mergedUntouched: METRIC_LABELS.mergedUntouched,
  laterDefects: STAT_LABELS.laterDefects,
  postMergeCiFailures: STAT_LABELS.postMergeCiFailures,
  totalCost: SPENDING_TEXT.total,
  costUsdPerMerge: METRIC_LABELS.costUsdPerMerge,
  costUsdPerReview: REVIEW_METRIC_LABELS.costUsdPerReview,
  withoutFindings: REVIEW_TILE_LABELS.withoutFindings,
  withMust: reviewWithMustTileLabel(),
  stoppedRuns: STAT_LABELS.stoppedRuns,
  internalErrors: FAILURE_COUNTS.internalErrors.label,
  unexpectedStops: FAILURE_COUNTS.unexpectedStops.label,
  medianMsInReview: METRIC_LABELS.medianMsInReview,
};

// 数の鍵ごとの、値と小さな行。
const TILE_TEXTS: Readonly<
  Record<TrendMetricId, (source: TileSource) => TileText>
> = {
  mergedCount: ({ metrics }) =>
    countTile(
      metrics.mergedCount,
      `${STAT_LABELS.closedCount} ${metrics.closedCount}`,
    ),
  // 分母は、人のコミットを数えられたマージと、閉じた PR である。数えられなかったマージを含まないので、「終わった PR」とは書かない。
  mergedUntouched: ({ metrics }) => ratioTile(metrics.mergedUntouched, "PR"),
  laterDefects: ({ metrics }) => ratioTile(metrics.laterDefects, "PR"),
  postMergeCiFailures: ({ metrics }) =>
    ratioTile(metrics.postMergeCiFailures, "PR"),
  totalCost: (source) =>
    usdTile(source.metrics.spending.totalUsd, costPerDayText(source)),
  // 数えるのは、マージしたタスクの実行だけである。すぐ横の費用の合計をマージの件数で割った額と、合わない訳を伝える。
  costUsdPerMerge: ({ metrics }) =>
    usdTile(
      metrics.costUsdPerMerge,
      `${SPENDING_TEXT.byWork.implementation}のみ`,
    ),
  costUsdPerReview: ({ metrics }) =>
    usdTile(
      metrics.reviews.costUsdPerReview,
      `レビュー${metrics.reviews.count}回`,
    ),
  // 2つの割合の分母は、指摘を数えたレビューである。レビューの回数より小さいことがある。
  withoutFindings: ({ metrics }) =>
    ratioTile(metrics.reviews.withoutFindings, REVIEW_TILE_LABELS.ratioNoun),
  withMust: ({ metrics }) =>
    ratioTile(metrics.reviews.withMust, REVIEW_TILE_LABELS.ratioNoun),
  stoppedRuns: ({ metrics }) => ratioTile(metrics.stoppedRuns, "実行"),
  internalErrors: (source) =>
    failureTile(FAILURE_COUNTS.internalErrors, source),
  unexpectedStops: (source) =>
    failureTile(FAILURE_COUNTS.unexpectedStops, source),
  medianMsInReview: ({ metrics }) => ({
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
 * @param source 期間の数字、区切りごとの数字、その絞り込み。区切りごとの数字は、値の下の小さな推移に使う。
 * @returns 大きな数字。
 */
export function statTile(id: TrendMetricId, source: TileSource): StatTile {
  return {
    id,
    label: TILE_LABELS[id],
    ...TILE_TEXTS[id](source),
    sparkline: sparklineFor(source.series, id),
  };
}
