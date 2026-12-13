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
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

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

// エポックからのミリ秒を、JST の暦の日付(`YYYY-MM-DD`)にする。
function jstDay(epochMs: number): string {
  return new Date(epochMs + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * 期間から、数字を問い合わせる範囲を決める。
 *
 * 終わりは、今日(JST)にする。始まりは、終わりから、日数 - 1 日遡った日である。
 * 今日を含めて数えるので、7日は今日を入れた7日になる。
 *
 * @param period 選んだ期間。
 * @param nowMs 今の時刻(エポックからのミリ秒)。
 * @returns 両端の日付と、区切りの単位。
 */
export function statsRange(period: StatsPeriod, nowMs: number): StatsRange {
  const { days, by } = PERIOD_SPANS[period];
  return {
    since: jstDay(nowMs - (days - 1) * DAY_MS),
    until: jstDay(nowMs),
    by,
  };
}
