import type { MetricsSeries } from "@/shared/api-types";
import { formatDate } from "@/shared/date-format";

/** 縦軸の上端の最小値。PR が1件だけの区切りが、枠いっぱいに伸びないようにする。 */
export const MIN_CHART_TOP = 4;

/** 棒グラフの1本。 */
type ChartBar = {
  /** 区切りの始まりの日(`YYYY-MM-DD`)。区切りを見分ける。 */
  readonly since: string;
  /** 読み上げの表に書く、区切りの名前。 */
  readonly label: string;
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
  /** どの区切りにも、終わった PR がないか。 */
  readonly empty: boolean;
  /** 最初の区切りの始まりの日。横軸の左端に出す。 */
  readonly startLabel: string;
  /** 最後の区切りの終わりの日。横軸の右端に出す。 */
  readonly endLabel: string;
};

// JST の暦の日(`YYYY-MM-DD`)を、日付の書き方(docs/ui/principles.md の「日付と時刻」)で書く。
function dayText(day: string, now: Date): string {
  return formatDate(new Date(`${day}T00:00:00+09:00`), now, "Asia/Tokyo");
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
  const top = Math.max(MIN_CHART_TOP, ...series.buckets.map(ended));
  const bars = series.buckets.map((bucket): ChartBar => {
    const untouched = bucket.metrics.mergedUntouched.numerator;
    const others = Math.max(0, ended(bucket) - untouched);
    return {
      since: bucket.since,
      label:
        bucket.since === bucket.until
          ? dayText(bucket.since, now)
          : `${dayText(bucket.since, now)}〜${dayText(bucket.until, now)}`,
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
    empty: bars.every((bar) => bar.ended === 0),
    startLabel: first === undefined ? "" : dayText(first.since, now),
    endLabel: last === undefined ? "" : dayText(last.until, now),
  };
}
