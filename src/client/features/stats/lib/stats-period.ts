import {
  readStatsScope,
  type StatsScope,
} from "@/client/features/stats/lib/stats-scope";
import { jstDayOf } from "@/shared/calendar-day";

/** 統計の画面で選べる期間。直近の7日、4週、12週。 */
export const STATS_PERIODS = ["7d", "4w", "12w"] as const;

export type StatsPeriod = (typeof STATS_PERIODS)[number];

/** 期間を選んでいないときの期間。 */
export const DEFAULT_STATS_PERIOD: StatsPeriod = "4w";

/** 期間の表示名。 */
export const STATS_PERIOD_LABELS = {
  "7d": "直近7日",
  "4w": "直近4週",
  "12w": "直近12週",
} as const satisfies Record<StatsPeriod, string>;

/** 区切りの単位。API の `by` と同じ。 */
type StatsStep = "day" | "week";

/** 期間の数字を問い合わせる範囲。日付は JST の `YYYY-MM-DD` で、両端を含む。 */
export type StatsRange = {
  readonly since: string;
  readonly until: string;
  readonly by: StatsStep;
};

// 期間ごとの、遡る日数と区切りの単位。84日を週で割ると、ちょうど12の区切りになる。
const PERIOD_SPANS: Readonly<
  Record<StatsPeriod, { readonly days: number; readonly by: StatsStep }>
> = {
  "7d": { days: 7, by: "day" },
  "4w": { days: 28, by: "day" },
  "12w": { days: 84, by: "week" },
};

const DAY_MS = 24 * 60 * 60 * 1000;

function isStatsPeriod(value: unknown): value is StatsPeriod {
  return STATS_PERIODS.some((period) => period === value);
}

/**
 * URL の問い合わせの値を、期間として読む。
 *
 * @param value URL の `period` の値。
 * @returns 知っている期間。ほかの値と、省いたときは undefined(呼ぶ側が既定の期間にする)。
 */
export function parseStatsPeriod(value: unknown): StatsPeriod | undefined {
  return isStatsPeriod(value) ? value : undefined;
}

/**
 * 期間を、URL の `period` に書く値にする。
 *
 * 既定の期間は書かない。既定の期間を指す URL を、`/stats` と `/stats?period=4w` の2つにしないため。
 *
 * @param period 選んだ期間。省いたときは undefined。
 * @returns URL に書く期間。既定の期間と、省いたときは undefined(書かない)。
 */
export function periodSearchValue(
  period: StatsPeriod | undefined,
): StatsPeriod | undefined {
  return period === DEFAULT_STATS_PERIOD ? undefined : period;
}

/**
 * 選択欄の値の変わりを、期間の変わりとして渡す関数を作る。
 *
 * @param onChange 期間が替わったときに呼ぶ関数。
 * @returns 選択欄の値(文字)を受け取る関数。知らない値は、何もしない。
 */
export function periodChangeHandler(
  onChange: (period: StatsPeriod) => void,
): (value: string) => void {
  return (value) => {
    const period = parseStatsPeriod(value);
    if (period !== undefined) onChange(period);
  };
}

/** 統計の画面が見せる範囲。選んだ期間と絞り込みである。 */
export type StatsCondition = StatsScope & {
  readonly period: StatsPeriod;
};

/** 統計の画面の URL の問い合わせ。既定の期間と、絞らない側は、書かない。 */
export type StatsSearch = StatsScope & {
  readonly period?: StatsPeriod | undefined;
};

/** 絞らずに開いたときの範囲。 */
export const DEFAULT_STATS_CONDITION: StatsCondition = {
  period: DEFAULT_STATS_PERIOD,
};

/**
 * 読んだ問い合わせから、見せる範囲を決める。
 *
 * @param search `readStatsSearch` が返した問い合わせ。
 */
export function statsConditionOf(search: StatsSearch): StatsCondition {
  return {
    period: search.period ?? DEFAULT_STATS_PERIOD,
    product: search.product,
    repository: search.repository,
  };
}

/**
 * 見せる範囲を、URL の問い合わせにする。
 *
 * @param condition 見せる範囲。
 */
export function statsSearchOf(condition: StatsCondition): StatsSearch {
  return {
    period: periodSearchValue(condition.period),
    product: condition.product,
    repository: condition.repository,
  };
}

/**
 * 見せる範囲が同じかを見分ける文字列を作る。読めた内容を、どの範囲のものとして覚えるかに使う。
 *
 * @param condition 見せる範囲。省いた欄と、undefined の欄は、同じに扱う。
 */
export function statsConditionKey({
  period,
  product,
  repository,
}: StatsCondition): string {
  return JSON.stringify([period, product ?? null, repository ?? null]);
}

/**
 * URL の問い合わせを、統計の画面の問い合わせとして読む。ルートの `validateSearch` が使う。
 *
 * `period` は、既定の期間(`DEFAULT_STATS_PERIOD`)と、読めない値と、省いたときに、undefined にする。
 * 絞り込みも、API が断る値は undefined にする(`readStatsScope`)。全体の数字が、絞った数字に見えないようにするため。
 * 読めない値でも、キーを undefined で返す。キーを省くと、ルーターが URL の元の値を残すため。
 *
 * @param search 読んだ問い合わせ。
 * @returns 統計の画面の問い合わせ。
 */
export function readStatsSearch(search: Record<string, unknown>): StatsSearch {
  return {
    period: periodSearchValue(parseStatsPeriod(search["period"])),
    ...readStatsScope(search),
  };
}

/**
 * 期間から、数字を問い合わせる範囲を決める。
 *
 * 終わりは、今日(JST)にする。始まりは、終わりから、日数 - 1日遡った日である。
 * 今日を含めて数えるので、7日は今日を入れた7日になる。
 *
 * @param period 選んだ期間。
 * @param nowMs 今の時刻(エポックからのミリ秒)。
 * @returns 両端の日付と、区切りの単位。
 */
export function statsRange(period: StatsPeriod, nowMs: number): StatsRange {
  const { days, by } = PERIOD_SPANS[period];
  return {
    since: jstDayOf(nowMs - (days - 1) * DAY_MS),
    until: jstDayOf(nowMs),
    by,
  };
}

/**
 * 期間の、推移の区切りの単位と数。数字を読む前に、グラフの骨組みを描くために使う。
 *
 * @param period 選んだ期間。
 */
export function statsBuckets(period: StatsPeriod): {
  readonly by: StatsStep;
  readonly count: number;
} {
  const { days, by } = PERIOD_SPANS[period];
  return { by, count: by === "week" ? days / 7 : days };
}
