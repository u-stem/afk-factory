import {
  type LinePoint,
  linePoints,
} from "@/client/features/stats/lib/line-shape";
import {
  REVIEW_ROW_LABELS,
  REVIEW_TILE_LABELS,
  reviewWithMustTileLabel,
} from "@/client/features/stats/lib/review-labels";
import { durationText, usdText } from "@/client/features/stats/lib/stat-format";
import {
  NO_STOPPED_RUNS_TEXT,
  STAT_LABELS,
} from "@/client/features/stats/lib/stat-labels";
import type { MetricsSeries } from "@/shared/api-types";
import { JST_TIME_ZONE, jstDayNoon, jstDayStart } from "@/shared/calendar-day";
import { formatDate } from "@/shared/date-format";
import {
  FAILURE_COUNTS,
  type FailureCountDef,
  failureEmptyText,
  METRIC_LABELS,
  type RecordedCount,
  recordedCountText,
  REVIEW_METRIC_LABELS,
  SPENDING_TEXT,
} from "@/shared/metrics-text";

/** 縦軸の上端の最小値。1件だけの区切りが、枠いっぱいに伸びないようにする。 */
export const MIN_CHART_TOP = 4;

// 日の目印を、すべての区切りの下に出す、区切りの数の上限。これを超えたら、両端だけにする。
const MAX_DAY_LABELS = 7;

/**
 * 縦軸の上端の値を、いちばん高い棒の高さから決める。
 *
 * 上端は、真ん中の線も整数になるよう、偶数にする。20 までは、その数を超えない最小の偶数、20 を超えたら、10 の倍数に切り上げる。
 * ただし、`MIN_CHART_TOP` より低くはしない。
 *
 * @param tallest いちばん高い棒の高さ(終わった PR かレビューの数)。
 * @returns 縦軸の上端の値。
 */
export function niceTop(tallest: number): number {
  if (tallest <= MIN_CHART_TOP) return MIN_CHART_TOP;
  if (tallest <= 20) return Math.ceil(tallest / 2) * 2;
  return Math.ceil(tallest / 10) * 10;
}

/** 縦軸の単位。数は件数、`usd` は米ドル、`duration` はミリ秒の時間。 */
export type AxisUnit = "count" | "usd" | "duration";

/** 縦軸の3つの目盛り。値は単位のとおり(件数、米ドル、ミリ秒)で、文字は、軸に書く形である。 */
export type AxisScale = {
  readonly top: number;
  /** 上端の半分。 */
  readonly middle: number;
  readonly labels: {
    readonly top: string;
    readonly middle: string;
    readonly zero: string;
  };
};

/** 米ドルの縦軸の上端の最小値。目盛りの文字が、小数第2位までに収まる最小の値である。 */
const MIN_USD_TOP = 0.4;

// 時間の単位。単位は、最大の値で選ぶ。上端の候補(`TOP_STEPS`)が、次の単位の 1 に届く境で替える。
// 50分を超えれば上端が60分になるので時間にし、20時間を超えれば上端が40時間になるので日にする。
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MIN_DURATION_TOP_MINUTES = 10;

// 浮動小数の誤差を落とす。0.1 × 4 のような積を、0.4 に戻すため。
function clean(value: number): number {
  return Number(value.toPrecision(12));
}

// 上端の候補。これに 10 のべきを掛ける。どれも、半分が、2.5 のような短い小数に収まる。
const TOP_STEPS = [1, 2, 4, 5, 6, 8] as const;

// 値以上の、いちばん小さい上端の候補。
function niceStep(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value));
  const scaled = clean(value / power);
  const step = TOP_STEPS.find((candidate) => scaled <= candidate) ?? 10;
  return clean(step * power);
}

function usdTick(value: number): string {
  return Number.isInteger(value)
    ? `$${value.toLocaleString("en-US")}`
    : `$${value.toFixed(2)}`;
}

function durationScale(max: number): AxisScale {
  const unit =
    max <= 50 * MINUTE_MS
      ? { label: "分", ms: MINUTE_MS, minTop: MIN_DURATION_TOP_MINUTES }
      : max <= 20 * HOUR_MS
        ? { label: "時間", ms: HOUR_MS, minTop: 1 }
        : { label: "日", ms: DAY_MS, minTop: 1 };
  const top = niceStep(Math.max(max / unit.ms, unit.minTop));
  return {
    top: top * unit.ms,
    middle: (top / 2) * unit.ms,
    labels: {
      top: `${top}${unit.label}`,
      middle: `${clean(top / 2)}${unit.label}`,
      zero: "0",
    },
  };
}

/**
 * 縦軸の上端、真ん中、0 の3つの目盛りを、いちばん大きい値から決める。
 *
 * - 件数: `niceTop` で決める。文字は数のまま
 * - 米ドル: 1、2、4、5、6、8 の 10 のべき(`$0.40` から)。文字は `$` を付ける
 * - 時間: 同じ決まりで、単位を最大の値で選ぶ(分、時間、日)。文字は数に単位を付ける
 *
 * 上端は、いちばん大きい値以上である。値が 0 でも、下限があるので、軸は描ける。
 *
 * @param unit 縦軸の単位。
 * @param max 区切りの中で、いちばん大きい値。件数、米ドル、ミリ秒のどれか。値がなければ 0。
 * @returns 3つの目盛りの値と文字。
 */
export function axisScale(unit: AxisUnit, max: number): AxisScale {
  switch (unit) {
    case "count": {
      const top = niceTop(max);
      return {
        top,
        middle: top / 2,
        labels: { top: String(top), middle: String(top / 2), zero: "0" },
      };
    }
    case "usd": {
      const top = niceStep(Math.max(max, MIN_USD_TOP));
      return {
        top,
        middle: top / 2,
        labels: { top: usdTick(top), middle: usdTick(top / 2), zero: "$0" },
      };
    }
    case "duration":
      return durationScale(max);
  }
}

/**
 * 推移の節の見出しを決める。棒が何の区切りかを言う。
 *
 * @param by 区切りの単位。
 * @returns 節の見出し。
 */
export function trendTitle(by: MetricsSeries["by"]): string {
  return by === "day" ? "日ごとの推移" : "週ごとの推移";
}

/**
 * 推移に出せる数。大きな数字の鍵と同じである。
 * どのタブに、どの順で並べるかは、`stats-tabs.ts` が決める。
 */
export const TREND_METRIC_IDS = [
  "mergedCount",
  "mergedUntouched",
  "laterDefects",
  "postMergeCiFailures",
  "totalCost",
  "costUsdPerMerge",
  "costUsdPerReview",
  "withoutFindings",
  "withMust",
  "stoppedRuns",
  "internalErrors",
  "unexpectedStops",
  "medianMsInReview",
] as const;

/** 推移に出せる数の鍵。 */
export type TrendMetricId = (typeof TREND_METRIC_IDS)[number];

/**
 * 文字を、推移に出せる数の鍵として読む。
 *
 * @param value ラジオの値など、外から来た文字。
 * @returns 鍵。知らない文字は undefined。
 */
export function parseTrendMetric(value: string): TrendMetricId | undefined {
  return TREND_METRIC_IDS.find((id) => id === value);
}

/**
 * ラジオの値の変わりを、推移に出す数の変わりとして渡す関数を作る。
 *
 * @param onSelect 数が選ばれたときに呼ぶ関数。
 * @returns ラジオの値(文字)を受け取る関数。知らない値は、何もしない。
 */
export function trendMetricChangeHandler(
  onSelect: (metric: TrendMetricId) => void,
): (value: string) => void {
  return (value) => {
    const metric = parseTrendMetric(value);
    if (metric !== undefined) onSelect(metric);
  };
}

type Bucket = MetricsSeries["buckets"][number];
type BucketMetrics = Bucket["metrics"];

// 2つの部分を積む棒にする数の決まり。棒の高さは全体、下の部分は注目する分で、残りが上の部分である。
type BarsDef = {
  readonly form: "bars";
  readonly unit: "count" | "usd";
  readonly total: (metrics: BucketMetrics) => number;
  readonly accent: (metrics: BucketMetrics) => number;
  /** 棒の高さの名前。吹き出しと、画面に出ない表の列に書く。 */
  readonly totalName: string;
  /** 下の部分(アクセント色)の名前。凡例と、吹き出しと、表の列に書く。 */
  readonly accentName: string;
  /** 上の部分(灰色)の名前。凡例に書く。金額では、吹き出しと、表の列にも書く。引き算では読みにくいため。 */
  readonly restName: string;
  readonly caption: string;
  readonly empty: string;
};

// 値の裏づけの数(「マージ3件」)。吹き出しの2行目と、画面に出ない表の2列目に書く。
type SupportDef = {
  readonly name: string;
  readonly suffix: string;
  readonly of: (metrics: BucketMetrics) => number;
};

// 1色の棒にする数の決まり。棒の高さは値で、2つの部分に分けない。値のない(null)区切りは、棒を描かない。
type SingleDef = {
  readonly form: "single";
  readonly value: (metrics: BucketMetrics) => number | null;
  readonly text: (metrics: BucketMetrics) => string;
  /** 値の名前。吹き出しと、画面に出ない表の列に書く。 */
  readonly name: string;
  readonly support?: SupportDef;
  readonly caption: string;
  readonly empty: (series: MetricsSeries, now: Date) => string;
};

// 折れ線にする数の決まり。出せない区切りは、値が null で、点を置かない。
type LineDef = {
  readonly form: "line";
  readonly unit: "usd" | "duration";
  readonly value: (metrics: BucketMetrics) => number | null;
  /** 値の名前。吹き出しと、画面に出ない表の列に書く。 */
  readonly name: string;
  readonly support?: SupportDef;
  readonly caption: string;
  readonly empty: string;
};

// 失敗の件数の決まり。記録のない区切りは、棒を描かず、「記録なし」と書く。
function failureDef(count: FailureCountDef, caption: string): SingleDef {
  return {
    form: "single",
    value: (metrics) => count.of(metrics).count,
    text: (metrics) => recordedCountText(count.of(metrics)),
    name: count.label,
    caption,
    empty: (series, now) =>
      failureEmptyText(
        count.label,
        recordingOf(series.buckets.map(({ metrics }) => count.of(metrics))),
        now,
      ),
  };
}

// 数ごとの、グラフの形と、周りに出す文。
// 割合は、折れ線にしない。日ごとの分母は 1 から 4 で、百分率にしないため(`docs/ui/stats.md` の「割合の見せ方」)。
const TREND_DEFS: Readonly<
  Record<TrendMetricId, BarsDef | SingleDef | LineDef>
> = {
  mergedCount: {
    form: "bars",
    unit: "count",
    total: (metrics) => metrics.pullRequestCount,
    accent: (metrics) => metrics.mergedCount,
    totalName: "終わった PR",
    accentName: STAT_LABELS.mergedCount,
    restName: STAT_LABELS.closedCount,
    caption: "区切りごとに終わった PR の数",
    empty: "この期間に終わった PR はありません。",
  },
  mergedUntouched: {
    form: "bars",
    unit: "count",
    total: (metrics) => metrics.pullRequestCount,
    accent: (metrics) => metrics.mergedUntouched.numerator,
    totalName: "終わった PR",
    accentName: "人の手を入れずにマージ",
    restName: "その他の終わった PR",
    caption: "区切りごとに終わった PR の数",
    empty: "この期間に終わった PR はありません。",
  },
  // 棒の高さは、不具合の数にする。マージした数まで積むと、棒の形が「マージした PR」と同じになり、いつ不具合が出たかを読めないため。
  laterDefects: {
    form: "single",
    value: (metrics) => metrics.laterDefects.numerator,
    text: (metrics) => `${metrics.laterDefects.numerator}件`,
    name: STAT_LABELS.laterDefects,
    support: {
      name: STAT_LABELS.mergedCount,
      suffix: "件",
      of: (metrics) => metrics.laterDefects.denominator,
    },
    caption: "区切りごとにマージした PR の、後からの不具合の数",
    empty: () => "この期間にマージした PR に、後からの不具合はありません。",
  },
  // 棒の高さを失敗の数だけにする訳は、後からの不具合と同じである。
  postMergeCiFailures: {
    form: "single",
    value: (metrics) => metrics.postMergeCiFailures.numerator,
    text: (metrics) => `${metrics.postMergeCiFailures.numerator}件`,
    name: STAT_LABELS.postMergeCiFailures,
    support: {
      name: "CI が終わった PR",
      suffix: "件",
      of: (metrics) => metrics.postMergeCiFailures.denominator,
    },
    caption: "区切りごとにマージした PR の、マージ後の CI 失敗の数",
    empty: () => "この期間にマージした PR に、マージ後の CI 失敗はありません。",
  },
  totalCost: {
    form: "bars",
    unit: "usd",
    total: (metrics) => metrics.spending.totalUsd,
    accent: (metrics) => metrics.spending.byWork.implementation,
    totalName: SPENDING_TEXT.total,
    accentName: SPENDING_TEXT.byWork.implementation,
    restName: [
      SPENDING_TEXT.byWork.review,
      SPENDING_TEXT.byWork.audit,
      SPENDING_TEXT.byWork.investigation,
    ].join("、"),
    caption: "区切りごとの費用の合計",
    empty: "この期間に費用はかかっていません。",
  },
  // 棒の高さを止まった数だけにする訳は、後からの不具合と同じである。始めた実行まで積むと、止まった分が埋もれる。
  stoppedRuns: {
    form: "single",
    value: (metrics) => metrics.stoppedRuns.numerator,
    text: (metrics) => `${metrics.stoppedRuns.numerator}件`,
    name: STAT_LABELS.stoppedRuns,
    support: {
      name: "始めた実行",
      suffix: "件",
      of: (metrics) => metrics.stoppedRuns.denominator,
    },
    caption: "区切りごとに始めた実行のうち、止まった実行の数",
    empty: () => NO_STOPPED_RUNS_TEXT,
  },
  medianMsInReview: {
    form: "line",
    unit: "duration",
    value: (metrics) => metrics.medianMsInReview,
    name: METRIC_LABELS.medianMsInReview,
    caption: "区切りごとの確認待ちの時間の中央値",
    empty: "この期間に確認待ちの時間を測れた PR はありません。",
  },
  costUsdPerMerge: {
    form: "line",
    unit: "usd",
    value: (metrics) => metrics.costUsdPerMerge,
    name: METRIC_LABELS.costUsdPerMerge,
    support: {
      name: "マージ",
      suffix: "件",
      of: (metrics) => metrics.mergedCount,
    },
    caption: "区切りごとのマージ1件あたりの費用",
    empty: "この期間にマージした PR はありません。",
  },
  costUsdPerReview: {
    form: "line",
    unit: "usd",
    value: (metrics) => metrics.reviews.costUsdPerReview,
    name: REVIEW_METRIC_LABELS.costUsdPerReview,
    support: {
      name: "レビュー",
      suffix: "回",
      of: (metrics) => metrics.reviews.count,
    },
    caption: "区切りごとのレビュー1回あたりの費用",
    empty: "この期間にレビューはありません。",
  },
  withoutFindings: {
    form: "bars",
    unit: "count",
    total: (metrics) => metrics.reviews.withoutFindings.denominator,
    accent: (metrics) => metrics.reviews.withoutFindings.numerator,
    totalName: REVIEW_ROW_LABELS.findingBase,
    accentName: REVIEW_TILE_LABELS.withoutFindings,
    restName: "指摘のあるレビュー",
    caption: "区切りごとの指摘を数えたレビューの数",
    empty: "この期間に指摘を数えたレビューはありません。",
  },
  withMust: {
    form: "bars",
    unit: "count",
    total: (metrics) => metrics.reviews.withMust.denominator,
    accent: (metrics) => metrics.reviews.withMust.numerator,
    totalName: REVIEW_ROW_LABELS.findingBase,
    accentName: reviewWithMustTileLabel(),
    restName: "MUST のないレビュー",
    caption: "区切りごとの指摘を数えたレビューの数",
    empty: "この期間に指摘を数えたレビューはありません。",
  },
  internalErrors: failureDef(
    FAILURE_COUNTS.internalErrors,
    "区切りごとの内部エラーの件数",
  ),
  unexpectedStops: failureDef(
    FAILURE_COUNTS.unexpectedStops,
    "区切りごとの予期しない停止の件数",
  ),
};

/**
 * 横軸に、区切りごとの日の目印を出すか。出さなければ、両端の日だけを出す。
 *
 * @param by 区切りの単位。
 * @param count 区切りの数。
 */
export function labelsEveryDay(
  by: MetricsSeries["by"],
  count: number,
): boolean {
  return by === "day" && count <= MAX_DAY_LABELS;
}

/**
 * 数を、棒にするか、折れ線にするかを答える。
 *
 * @param metric 推移に出す数の鍵。
 * @returns グラフの形。
 */
export function trendFormOf(metric: TrendMetricId): "bars" | "line" {
  return TREND_DEFS[metric].form === "line" ? "line" : "bars";
}

/**
 * 区切りごとの、グラフにする値を取り出す。大きな数字の下の小さな推移が使う。
 *
 * 棒は、棒の高さ(分母、件数、費用)である。折れ線は、折れ線の値である。出せない区切りと、記録のない区切りは null である。
 *
 * @param series 区切りごとの数字。古い順。
 * @param metric 推移に出す数の鍵。
 * @returns 区切りごとの値。
 */
export function trendValues(
  series: MetricsSeries,
  metric: TrendMetricId,
): (number | null)[] {
  const def = TREND_DEFS[metric];
  return series.buckets.map(({ metrics }) =>
    def.form === "bars" ? def.total(metrics) : def.value(metrics),
  );
}

/** 吹き出しの1行。名前は折り返してよく、値は折り返さない。 */
type TrendRow = {
  readonly name: string;
  readonly value: string;
};

/** 区切り1つの、吹き出しと読み上げに出す中身。 */
export type TrendBucket = {
  /** 区切りの始まりの日(`YYYY-MM-DD`)。区切りを見分ける。 */
  readonly since: string;
  /** 区切りの名前。日ごとは日付、週ごとは「始まり〜終わり」。 */
  readonly label: string;
  /** 名前の後に並べる行。 */
  readonly lines: readonly TrendRow[];
  /** 吹き出しと同じ内容の、読み上げの文。 */
  readonly spoken: string;
  /** 画面に出ない表の、期間の後ろの列の値。 */
  readonly cells: readonly string[];
};

/** 棒グラフの1本。 */
export type TrendBar = {
  /** 棒の高さ。区切りの中で数えたものの数か、費用(米ドル)。 */
  readonly total: number;
  /** そのうち、下の部分(アクセント色)に数える数。 */
  readonly accent: number;
  /** 残りの数。上の部分(灰色)になる。 */
  readonly rest: number;
  /** 下の部分の高さ。縦軸の上端を 100 とする。 */
  readonly accentPercent: number;
  /** 上の部分の高さ。縦軸の上端を 100 とする。 */
  readonly restPercent: number;
};

/** グラフの周りに出す、数ごとの文。 */
type TrendTexts = {
  /** グラフの中央に出す、数えたものがない期間の文。 */
  readonly empty: string;
  /** 画面に出ない表の見出し。 */
  readonly caption: string;
  /** 画面に出ない表の、期間の後ろの列の名前。 */
  readonly headers: readonly string[];
};

/** 棒グラフにも折れ線にも共通する形。 */
type TrendBase = {
  /** 古い順の区切り。 */
  readonly buckets: readonly TrendBucket[];
  readonly axis: AxisScale;
  /** どの区切りにも、グラフにする値がないか。棒は数が 0 か記録がなく、折れ線は値が出せない。 */
  readonly empty: boolean;
  /** 日ごとの区切りが少ないときの、区切りごとの日の目印。最初と、月が替わる日は、月も書く。それ以外は、日だけを書く。多いときと、週ごとのときは undefined。 */
  readonly dayLabels: readonly string[] | undefined;
  /** 最初の区切りの始まりの日。横軸の左端に出す。 */
  readonly startLabel: string;
  /** 最後の区切りの終わりの日。横軸の右端に出す。 */
  readonly endLabel: string;
  readonly texts: TrendTexts;
};

/** 推移のグラフと、その周りに出す文字。形(`form`)で、棒か折れ線に分かれる。 */
export type TrendModel = TrendBase &
  (
    | {
        readonly form: "bars";
        /** 区切りごとの棒。記録のない区切りは undefined。`buckets` と同じ並び。 */
        readonly bars: readonly (TrendBar | undefined)[];
        /** 凡例。下の部分(アクセント色)と、上の部分(灰色)の名前。1色の棒は、分ける部分がないので undefined。 */
        readonly legend:
          { readonly accent: string; readonly rest: string } | undefined;
      }
    | {
        readonly form: "line";
        /** 区切りごとの点。値のない区切りは undefined。`buckets` と同じ並び。 */
        readonly points: readonly (LinePoint | undefined)[];
      }
  );

// JST の暦の日(`YYYY-MM-DD`)を、日付の書き方(docs/ui/principles.md の「日付と時刻」)で書く。
function dayText(day: string, now: Date): string {
  return formatDate(jstDayStart(day), now, JST_TIME_ZONE);
}

// 日ごとの区切りの下に出す目印。最初と、前の区切りと月が違う日は「12月4日」、ほかは日だけ(`5`)。
// 区切りの枠は狭い(390px で 46px ほど)ので、年は書かない。年をまたいでも、吹き出しに、年を含む日付が出る。
function dayLabel(day: string, previous: string | undefined): string {
  const dayNumber = String(Number(day.slice(8, 10)));
  const monthChanged =
    previous === undefined || previous.slice(0, 7) !== day.slice(0, 7);
  return monthChanged
    ? `${Number(day.slice(5, 7))}月${dayNumber}日`
    : dayNumber;
}

function bucketOf(
  bucket: Bucket,
  now: Date,
  lines: readonly TrendRow[],
  cells: readonly string[],
): TrendBucket {
  const label =
    bucket.since === bucket.until
      ? dayText(bucket.since, now)
      : `${dayText(bucket.since, now)}〜${dayText(bucket.until, now)}`;
  return {
    since: bucket.since,
    label,
    lines,
    spoken: `${label}、${lines.map((line) => `${line.name} ${line.value}`).join("、")}`,
    cells,
  };
}

// 横軸の周りに出す文字。形によらず同じである。
type TrendFrame = Pick<TrendBase, "dayLabels" | "startLabel" | "endLabel">;

// 棒1本の、全体と、下の部分の数。
type BarCount = { readonly total: number; readonly accent: number };

function barsModel(
  def: BarsDef,
  series: MetricsSeries,
  now: Date,
  frame: TrendFrame,
): Extract<TrendModel, { form: "bars" }> {
  const counts = series.buckets.map((bucket) => ({
    bucket,
    total: def.total(bucket.metrics),
    accent: def.accent(bucket.metrics),
  }));
  const axis = axisScale(def.unit, Math.max(0, ...counts.map((c) => c.total)));
  // 金額は、残りの額も書く。引き算では読みにくいため。
  const parts = [
    { name: def.totalName, of: (c: BarCount) => c.total },
    { name: def.accentName, of: (c: BarCount) => c.accent },
    ...(def.unit === "usd"
      ? [{ name: def.restName, of: (c: BarCount) => c.total - c.accent }]
      : []),
  ];
  const text = def.unit === "usd" ? usdText : String;
  return {
    ...frame,
    form: "bars",
    axis,
    legend: { accent: def.accentName, rest: def.restName },
    empty: counts.every((count) => count.total === 0),
    texts: {
      empty: def.empty,
      caption: def.caption,
      headers: parts.map(({ name }) => name),
    },
    buckets: counts.map((count) => {
      const lines = parts.map(({ name, of }) => ({
        name,
        value: text(of(count)),
      }));
      return bucketOf(
        count.bucket,
        now,
        lines,
        lines.map(({ value }) => value),
      );
    }),
    bars: counts.map(({ total, accent }) => {
      const rest = Math.max(0, total - accent);
      return {
        total,
        accent,
        rest,
        accentPercent: (accent / axis.top) * 100,
        restPercent: (rest / axis.top) * 100,
      };
    }),
  };
}

// 区切りごとの記録の揃い方から、並び全体の揃い方を決める。どの区切りも同じなら、それにする。
function recordingOf(counts: readonly RecordedCount[]): RecordedCount {
  const total = counts.reduce((sum, { count }) => sum + (count ?? 0), 0);
  const since = counts[0]?.since ?? null;
  if (counts.every(({ recording }) => recording === "full")) {
    return { count: total, recording: "full", since };
  }
  return counts.every(({ recording }) => recording === "none")
    ? { count: null, recording: "none", since }
    : { count: total, recording: "partial", since };
}

// 値1つと、あれば裏づけの数を、吹き出しの行と、画面に出ない表の列にする。1色の棒と折れ線が使う。
function valueHeaders(def: SingleDef | LineDef): readonly string[] {
  return def.support === undefined ? [def.name] : [def.name, def.support.name];
}

function valueBucket(
  def: SingleDef | LineDef,
  bucket: Bucket,
  now: Date,
  text: string,
): TrendBucket {
  const { support } = def;
  const lines: readonly TrendRow[] = [
    { name: def.name, value: text },
    ...(support === undefined
      ? []
      : [
          {
            name: support.name,
            value: `${support.of(bucket.metrics)}${support.suffix}`,
          },
        ]),
  ];
  return bucketOf(
    bucket,
    now,
    lines,
    lines.map((line) => line.value),
  );
}

function singleModel(
  def: SingleDef,
  series: MetricsSeries,
  now: Date,
  frame: TrendFrame,
): Extract<TrendModel, { form: "bars" }> {
  const values = series.buckets.map(({ metrics }) => def.value(metrics));
  const axis = axisScale("count", Math.max(0, ...values.map((v) => v ?? 0)));
  return {
    ...frame,
    form: "bars",
    axis,
    legend: undefined,
    empty: values.every((value) => value === null || value === 0),
    texts: {
      empty: def.empty(series, now),
      caption: def.caption,
      headers: valueHeaders(def),
    },
    buckets: series.buckets.map((bucket) =>
      valueBucket(def, bucket, now, def.text(bucket.metrics)),
    ),
    bars: values.map((value) =>
      value === null
        ? undefined
        : {
            total: value,
            accent: value,
            rest: 0,
            accentPercent: (value / axis.top) * 100,
            restPercent: 0,
          },
    ),
  };
}

function lineModel(
  def: LineDef,
  series: MetricsSeries,
  now: Date,
  frame: TrendFrame,
): Extract<TrendModel, { form: "line" }> {
  const values = series.buckets.map(({ metrics }) => def.value(metrics));
  const axis = axisScale(
    def.unit,
    Math.max(0, ...values.flatMap((value) => (value === null ? [] : [value]))),
  );
  const valueText = def.unit === "usd" ? usdText : durationText;
  return {
    ...frame,
    form: "line",
    axis,
    empty: values.every((value) => value === null),
    texts: {
      empty: def.empty,
      caption: def.caption,
      headers: valueHeaders(def),
    },
    buckets: series.buckets.map((bucket) =>
      valueBucket(def, bucket, now, valueText(def.value(bucket.metrics))),
    ),
    points: linePoints(values, axis.top),
  };
}

/**
 * 区切りごとの数字から、推移のグラフの形を作る。
 *
 * 数(`metric`)が、棒にするか折れ線にするかと、縦軸の単位と、周りの文を決める。
 * - 割合と費用の合計は、2つの部分を積む棒にする。棒の高さは分母(費用の合計)、下の部分(アクセント色)は分子(実装)、上の部分(灰色)は残りである
 * - 失敗の件数、止まった実行、後からの不具合、マージ後の CI 失敗は、1色の棒にする。記録のない区切りは、棒を描かず、「記録なし」と書く
 * - 時間の中央値と、1件あたりの費用は折れ線にする。出せない区切りは、点を置かず、前後の点をつなぐ。0 にはしない
 *
 * @param series 区切りごとの数字。古い順。
 * @param today 今日(JST、`YYYY-MM-DD`)。日付に年を書くかを決める。
 * @param metric 推移に出す数の鍵。
 * @returns グラフの形。
 */
export function trendModel(
  series: MetricsSeries,
  today: string,
  metric: TrendMetricId,
): TrendModel {
  const now = jstDayNoon(today);
  const def = TREND_DEFS[metric];
  const first = series.buckets[0];
  const last = series.buckets.at(-1);
  const frame: TrendFrame = {
    dayLabels: labelsEveryDay(series.by, series.buckets.length)
      ? series.buckets.map((bucket, index) =>
          dayLabel(bucket.since, series.buckets[index - 1]?.since),
        )
      : undefined,
    startLabel: first === undefined ? "" : dayText(first.since, now),
    endLabel: last === undefined ? "" : dayText(last.until, now),
  };
  switch (def.form) {
    case "bars":
      return barsModel(def, series, now, frame);
    case "single":
      return singleModel(def, series, now, frame);
    case "line":
      return lineModel(def, series, now, frame);
  }
}
