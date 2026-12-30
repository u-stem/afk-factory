/** 数字を区切る単位。`day` は暦の1日、`week` は始まりから数えた連続する7日。 */
export const SERIES_STEPS = ["day", "week"] as const;

export type SeriesStep = (typeof SERIES_STEPS)[number];

/** 1回で返せる区切りの数の上限。 */
export const MAX_SERIES_BUCKETS = 100;

/** JST の暦の日で数えた、含む両端の範囲。日付は `YYYY-MM-DD`。 */
export type DayRange = {
  readonly since: string;
  readonly until: string;
};

/** 区切れなかった理由。 */
export type SplitFailure = "since_after_until" | "too_many_buckets";

export type SplitResult =
  | { readonly ok: true; readonly value: readonly DayRange[] }
  | { readonly ok: false; readonly reason: SplitFailure };

const STEP_DAYS: Readonly<Record<SeriesStep, number>> = { day: 1, week: 7 };

const DAY_MS = 24 * 60 * 60 * 1000;
/** JST が UTC より進んでいるミリ秒。JST に夏時間はなく、いつも同じ。 */
export const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

// 西暦1年3月1日から数えた日の通し番号にする(proleptic Gregorian)。
// `Date` を使えない層なので、暦の計算を自分で持つ。月を3月始まりにして、閏日を年の終わりに置く。
function toDayNumber(text: string): number {
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(5, 7));
  const day = Number(text.slice(8, 10));
  const shiftedYear = month <= 2 ? year - 1 : year;
  const shiftedMonth = month <= 2 ? month + 9 : month - 3;
  const dayOfYear = Math.floor((153 * shiftedMonth + 2) / 5) + day - 1;
  return (
    365 * shiftedYear +
    Math.floor(shiftedYear / 4) -
    Math.floor(shiftedYear / 100) +
    Math.floor(shiftedYear / 400) +
    dayOfYear
  );
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, "0");
}

// `toDayNumber` の逆。
function fromDayNumber(dayNumber: number): string {
  const era = Math.floor(dayNumber / 146097);
  const dayOfEra = dayNumber - era * 146097;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36524) -
      Math.floor(dayOfEra / 146096)) /
      365,
  );
  const dayOfYear =
    dayOfEra -
    (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const shiftedMonth = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * shiftedMonth + 2) / 5) + 1;
  const month = shiftedMonth < 10 ? shiftedMonth + 3 : shiftedMonth - 9;
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/**
 * ある時刻の、JST の暦の日付を返す。
 *
 * @param epochMs UTC のミリ秒。
 * @returns `YYYY-MM-DD`。
 */
export function jstDayOf(epochMs: number): string {
  return fromDayNumber(
    Math.floor((epochMs + JST_OFFSET_MS) / DAY_MS) + toDayNumber("1970-01-01"),
  );
}

/**
 * 日の範囲を、始まりから順に、切れ目なく重ならない区切りに分ける。
 *
 * 最後の区切りは、終わりの日で終える。`week` の最後は、7日に満たないことがある。
 * 区切りの数は先に数え、上限を超えるなら、区切りを作らずに断る。
 *
 * @param since 始まりの日(`YYYY-MM-DD`、含む)。暦にある日付であること。
 * @param until 終わりの日(`YYYY-MM-DD`、含む)。暦にある日付であること。
 * @param by 区切る単位。
 * @returns 古い順の区切り。始まりが終わりより後か、上限を超えるときは理由。
 */
export function splitDays(
  since: string,
  until: string,
  by: SeriesStep,
): SplitResult {
  const first = toDayNumber(since);
  const last = toDayNumber(until);
  if (first > last) return { ok: false, reason: "since_after_until" };
  const stepDays = STEP_DAYS[by];
  const count = Math.ceil((last - first + 1) / stepDays);
  if (count > MAX_SERIES_BUCKETS) {
    return { ok: false, reason: "too_many_buckets" };
  }
  return {
    ok: true,
    value: Array.from({ length: count }, (_, index) => {
      const start = first + index * stepDays;
      return {
        since: fromDayNumber(start),
        until: fromDayNumber(Math.min(start + stepDays - 1, last)),
      };
    }),
  };
}
