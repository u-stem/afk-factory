/** JST が UTC より進んでいるミリ秒。JST に夏時間はなく、いつも同じ。 */
export const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** JST の IANA の時間帯の名前。`Intl` に渡す。 */
export const JST_TIME_ZONE = "Asia/Tokyo";

// ISO 8601 の時刻に付ける、JST の UTC からのずれ。`JST_OFFSET_MS` と同じ値の書き方。
const JST_OFFSET_TEXT = "+09:00";

const CALENDAR_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * 文字列が、暦にある日付(`YYYY-MM-DD`)かを見る。
 *
 * 暦にない日付(2 月 30 日など)は断る。`Date.UTC` は繰り上げるので、書き戻して同じ日付かで見分ける。
 * 西暦 0000 年から 0099 年は、`Date.UTC` が 1900 年代に読み替えるので、書き戻しが合わず断る。
 * サーバーの `parseJstDay`(`server/presentation/jst-date.ts`)と、同じ答えを返す。
 *
 * @param text 日付の文字列。
 */
export function isCalendarDay(text: string): boolean {
  const match = CALENDAR_DAY.exec(text);
  if (match === null) return false;
  const utc = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  );
  return new Date(utc).toISOString().slice(0, 10) === text;
}

/**
 * ある時刻の、JST の暦の日付を返す。
 *
 * @param epochMs エポックからのミリ秒。
 * @returns `YYYY-MM-DD`。
 */
export function jstDayOf(epochMs: number): string {
  return new Date(epochMs + JST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * JST の暦の日の、0 時の時刻を返す。
 *
 * @param day JST の暦の日付(`YYYY-MM-DD`)。
 */
export function jstDayStart(day: string): Date {
  return new Date(`${day}T00:00:00${JST_OFFSET_TEXT}`);
}

/**
 * JST の暦の日の、正午の時刻を返す。日付だけが要る比べ方で、日の境に寄らない時刻として使う。
 *
 * @param day JST の暦の日付(`YYYY-MM-DD`)。
 */
export function jstDayNoon(day: string): Date {
  return new Date(`${day}T12:00:00${JST_OFFSET_TEXT}`);
}
