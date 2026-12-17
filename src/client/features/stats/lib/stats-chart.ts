import type { MetricsSeries } from "@/shared/api-types";
import { JST_TIME_ZONE, jstDayNoon, jstDayStart } from "@/shared/calendar-day";
import { formatDate } from "@/shared/date-format";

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

/**
 * 推移の節の見出しを決める。棒が何の区切りかを言う。
 *
 * @param by 区切りの単位。
 * @returns 節の見出し。
 */
export function trendTitle(by: MetricsSeries["by"]): string {
  return by === "day" ? "日ごとの推移" : "週ごとの推移";
}

/** 棒グラフの種類。どの数を棒にするかを決める。 */
export type ChartKind = "pullRequests" | "reviews";

/** 棒グラフの1本。 */
type ChartBar = {
  /** 区切りの始まりの日(`YYYY-MM-DD`)。区切りを見分ける。 */
  readonly since: string;
  /** 区切りの名前。読み上げの表と、棒を指したときの読み出しに書く。 */
  readonly label: string;
  /** 棒を指したときの読み出しに書く、数の文。 */
  readonly summary: string;
  /** 棒の高さ。区切りの中で数えたもの(終わった PR、レビュー)の数。 */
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

/** 棒グラフの周りに出す、種類ごとの文。 */
type ChartTexts = {
  /** 数えたものが、どの区切りにもないときに、グラフの中央に出す文。 */
  readonly empty: string;
  /** 下の部分(アクセント色)の名前。凡例と、画面に出ない表の列に書く。 */
  readonly accentLegend: string;
  /** 上の部分(灰色)の名前。凡例に書く。 */
  readonly restLegend: string;
  /** 画面に出ない表の見出し。 */
  readonly caption: string;
  /** 画面に出ない表の、棒の高さの列の名前。 */
  readonly totalColumn: string;
};

/** 棒グラフと、その周りに出す文字。 */
export type ChartModel = {
  /** 古い順の棒。 */
  readonly bars: readonly ChartBar[];
  /** 縦軸の上端の値。 */
  readonly top: number;
  /** 縦軸の真ん中の線の値。上端の半分。 */
  readonly middle: number;
  /** どの区切りにも、数えたものがないか。 */
  readonly empty: boolean;
  /** 日ごとの区切りが少ないときの、区切りごとの日の目印。最初と、月が替わる日は、月も書く。それ以外は、日だけを書く。多いときと、週ごとのときは undefined。 */
  readonly dayLabels: readonly string[] | undefined;
  /** 最初の区切りの始まりの日。横軸の左端に出す。 */
  readonly startLabel: string;
  /** 最後の区切りの終わりの日。横軸の右端に出す。 */
  readonly endLabel: string;
  /** 凡例、空の文、画面に出ない表の文字。 */
  readonly texts: ChartTexts;
};

type Bucket = MetricsSeries["buckets"][number];

// 種類ごとの、棒にする数と、周りに出す文。
// 終わった PR は、全体を人の手を入れずにマージした数で分ける。レビューは、コードを動かしたレビューで分ける。
const CHART_DEFS: Readonly<
  Record<
    ChartKind,
    {
      readonly total: (bucket: Bucket) => number;
      readonly accent: (bucket: Bucket) => number;
      readonly summary: (total: number, accent: number) => string;
      readonly texts: ChartTexts;
    }
  >
> = {
  pullRequests: {
    total: (bucket) => bucket.metrics.pullRequestCount,
    accent: (bucket) => bucket.metrics.mergedUntouched.numerator,
    summary: (total, accent) =>
      `終わった PR ${total}、うち人の手を入れずにマージ ${accent}`,
    texts: {
      empty: "この期間に終わった PR はありません。",
      accentLegend: "人の手を入れずにマージ",
      restLegend: "そのほかの終わった PR",
      caption: "区切りごとに終わった PR の数",
      totalColumn: "終わった PR",
    },
  },
  reviews: {
    total: (bucket) => bucket.metrics.reviews.count,
    accent: (bucket) => bucket.metrics.reviews.executedCount,
    summary: (total, accent) =>
      `レビュー ${total}、うちコードを動かしたレビュー ${accent}`,
    texts: {
      empty: "この期間にレビューはありません。",
      accentLegend: "コードを動かしたレビュー",
      restLegend: "読むだけのレビュー",
      caption: "区切りごとのレビューの数",
      totalColumn: "レビュー",
    },
  },
};

// JST の暦の日(`YYYY-MM-DD`)を、日付の書き方(docs/ui/principles.md の「日付と時刻」)で書く。
function dayText(day: string, now: Date): string {
  return formatDate(jstDayStart(day), now, JST_TIME_ZONE);
}

// 日ごとの区切りの下に出す目印。最初と、前の区切りと月が違う日は「12月4日」、ほかは日だけ(`5`)。
// 区切りの枠は狭い(390px で 46px ほど)ので、年は書かない。年をまたいでも、読み出しに、年を含む日付が出る。
function dayLabel(day: string, previous: string | undefined): string {
  const dayNumber = String(Number(day.slice(8, 10)));
  const monthChanged =
    previous === undefined || previous.slice(0, 7) !== day.slice(0, 7);
  return monthChanged
    ? `${Number(day.slice(5, 7))}月${dayNumber}日`
    : dayNumber;
}

/**
 * 区切りごとの数字から、棒グラフの形を作る。
 *
 * 棒の高さは、その区切りで数えたものの数である。終わった PR は `pullRequestCount`、レビューは `reviews.count` を使う。
 * 下の部分は、終わった PR なら人の手を入れずにマージした数、レビューならコードを動かしたレビューの数である。上の部分は、残りである。
 * 縦軸の上端は、いちばん高い棒で決める。ただし、`MIN_CHART_TOP` より低くはしない。
 *
 * @param series 区切りごとの数字。古い順。
 * @param today 今日(JST、`YYYY-MM-DD`)。日付に年を書くかを決める。
 * @param kind 棒にする数の種類。
 * @returns 棒グラフの形。
 */
export function chartModel(
  series: MetricsSeries,
  today: string,
  kind: ChartKind,
): ChartModel {
  const now = jstDayNoon(today);
  const def = CHART_DEFS[kind];
  const top = niceTop(Math.max(0, ...series.buckets.map(def.total)));
  const bars = series.buckets.map((bucket): ChartBar => {
    const total = def.total(bucket);
    const accent = def.accent(bucket);
    const rest = Math.max(0, total - accent);
    return {
      since: bucket.since,
      label:
        bucket.since === bucket.until
          ? dayText(bucket.since, now)
          : `${dayText(bucket.since, now)}〜${dayText(bucket.until, now)}`,
      summary: def.summary(total, accent),
      total,
      accent,
      rest,
      accentPercent: (accent / top) * 100,
      restPercent: (rest / top) * 100,
    };
  });
  const first = series.buckets[0];
  const last = series.buckets.at(-1);
  return {
    bars,
    top,
    middle: top / 2,
    dayLabels:
      series.by === "day" && series.buckets.length <= MAX_DAY_LABELS
        ? series.buckets.map((bucket, index) =>
            dayLabel(bucket.since, series.buckets[index - 1]?.since),
          )
        : undefined,
    empty: bars.every((bar) => bar.total === 0),
    startLabel: first === undefined ? "" : dayText(first.since, now),
    endLabel: last === undefined ? "" : dayText(last.until, now),
    texts: def.texts,
  };
}
