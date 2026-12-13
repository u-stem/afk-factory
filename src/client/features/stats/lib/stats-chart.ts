import type { MetricsSeries } from "@/shared/api-types";
import { formatDate } from "@/shared/date-format";

/** 縦軸の上端の最小値。PR が1件だけの区切りが、枠いっぱいに伸びないようにする。 */
export const MIN_CHART_TOP = 4;

// 日の目印を、すべての区切りの下に出す、区切りの数の上限。これを超えたら、両端だけにする。
const MAX_DAY_LABELS = 7;

/**
 * 縦軸の上端の値を、いちばん高い棒の高さから決める。
 *
 * 上端は、真ん中の線も整数になるよう、偶数にする。20 までは、その数を超えない最小の偶数、20 を超えたら、10 の倍数に切り上げる。
 * ただし、`MIN_CHART_TOP` より低くはしない。
 *
 * @param tallest いちばん高い棒の高さ(終わった PR の数)。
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

/** 棒グラフの1本。 */
type ChartBar = {
  /** 区切りの始まりの日(`YYYY-MM-DD`)。区切りを見分ける。 */
  readonly since: string;
  /** 区切りの名前。読み上げの表と、棒を指したときの読み出しに書く。 */
  readonly label: string;
  /** 棒を指したときの読み出しに書く、数の文。 */
  readonly summary: string;
  /** 区切りの中で終わった PR の数。 */
  readonly ended: number;
  /** そのうち、人の手を入れずにマージした数。 */
  readonly untouched: number;
  /** 残りの数。 */
  readonly others: number;
  /** 下の部分(人の手を入れずにマージ)の高さ。縦軸の上端を 100 とする。 */
  readonly untouchedPercent: number;
  /** 上の部分(残り)の高さ。縦軸の上端を 100 とする。 */
  readonly othersPercent: number;
};

/** 棒グラフと、その周りに出す文字。 */
export type ChartModel = {
  /** 古い順の棒。 */
  readonly bars: readonly ChartBar[];
  /** 縦軸の上端の値。 */
  readonly top: number;
  /** 縦軸の真ん中の線の値。上端の半分。 */
  readonly middle: number;
  /** どの区切りにも、終わった PR がないか。 */
  readonly empty: boolean;
  /** 日ごとの区切りが少ないときの、区切りごとの日の目印。最初と、月が替わる日は、月も書く。それ以外は、日だけを書く。多いときと、週ごとのときは undefined。 */
  readonly dayLabels: readonly string[] | undefined;
  /** 最初の区切りの始まりの日。横軸の左端に出す。 */
  readonly startLabel: string;
  /** 最後の区切りの終わりの日。横軸の右端に出す。 */
  readonly endLabel: string;
};

// JST の暦の日(`YYYY-MM-DD`)を、日付の書き方(docs/ui/principles.md の「日付と時刻」)で書く。
function dayText(day: string, now: Date): string {
  return formatDate(new Date(`${day}T00:00:00+09:00`), now, "Asia/Tokyo");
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
 * 棒の高さは、その区切りで終わった PR の数(`pullRequestCount`)である。
 * 下の部分は、人の手を入れずにマージした数、上の部分は、残りの終わった PR である。
 * 縦軸の上端は、いちばん高い棒で決める。ただし、`MIN_CHART_TOP` より低くはしない。
 *
 * @param series 区切りごとの数字。古い順。
 * @param today 今日(JST、`YYYY-MM-DD`)。日付に年を書くかを決める。
 * @returns 棒グラフの形。
 */
export function chartModel(series: MetricsSeries, today: string): ChartModel {
  const now = new Date(`${today}T12:00:00+09:00`);
  const ended = (bucket: MetricsSeries["buckets"][number]) =>
    bucket.metrics.pullRequestCount;
  const top = niceTop(Math.max(0, ...series.buckets.map(ended)));
  const bars = series.buckets.map((bucket): ChartBar => {
    const untouched = bucket.metrics.mergedUntouched.numerator;
    const others = Math.max(0, ended(bucket) - untouched);
    return {
      since: bucket.since,
      label:
        bucket.since === bucket.until
          ? dayText(bucket.since, now)
          : `${dayText(bucket.since, now)}〜${dayText(bucket.until, now)}`,
      summary: `終わった PR ${ended(bucket)}、うち人の手を入れずにマージ ${untouched}`,
      ended: ended(bucket),
      untouched,
      others,
      untouchedPercent: (untouched / top) * 100,
      othersPercent: (others / top) * 100,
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
    empty: bars.every((bar) => bar.ended === 0),
    startLabel: first === undefined ? "" : dayText(first.since, now),
    endLabel: last === undefined ? "" : dayText(last.until, now),
  };
}
