import { isCalendarDay } from "@/shared/calendar-day";

// 年は省ける。時は2桁で、24時間で書く。
const LOCAL_DATE_TIME =
  /^(?:(\d{4})-)?(\d{2}-\d{2}) +([01]\d|2[0-3]):([0-5]\d)$/;

// 年を省いた日付が次に来るまでに見る年の数。2月29日は、最大で8年空く(2096年の次は2104年)。
const YEARS_TO_SEARCH = 8;

// 時間帯の壁の時計の読みを、UTC の時刻とみなしたミリ秒にする。時間帯のずれを測るのに使う。
function wallClockMs(at: number, format: Intl.DateTimeFormat): number {
  const part = new Map(
    format.formatToParts(at).map(({ type, value }) => [type, value]),
  );
  const read = (type: Intl.DateTimeFormatPartTypes) => Number(part.get(type));
  return Date.UTC(
    read("year"),
    read("month") - 1,
    read("day"),
    read("hour"),
    read("minute"),
    read("second"),
  );
}

// 壁の時計の読みになる時刻を求める。夏時間の切り替えで、その読みがない日は undefined。
function instantOf(
  wall: number,
  format: Intl.DateTimeFormat,
): Date | undefined {
  // ずれは、求める時刻のものを使う。最初の見積もりは切り替えの反対側に落ちることがあるので、もう1度測る。
  const first = wall - (wallClockMs(wall, format) - wall);
  const at = wall - (wallClockMs(first, format) - first);
  return wallClockMs(at, format) === wall ? new Date(at) : undefined;
}

/**
 * 利用者が書いた日時を、時間帯の日時として読む。
 *
 * `YYYY-MM-DD HH:MM` と `MM-DD HH:MM` を受ける。年を省いたら、次に来るその日時にする。今と同じ分は、もう始まっているので、次の年にする。
 * 年を書いた日時は、過ぎていても、そのまま返す。
 *
 * @param text 日時の文字列。前後の空白は無視する。
 * @param now 今の時刻。年を省いたときに使う。
 * @param timeZone 読む時間帯(IANA の名前)。undefined なら、この端末の時間帯。
 * @returns 日時。形が違うか、暦か時計にない日時なら undefined。
 */
export function parseLocalDateTime(
  text: string,
  now: Date,
  timeZone: string | undefined,
): Date | undefined {
  const match = LOCAL_DATE_TIME.exec(text.trim());
  if (match === null) return undefined;
  const [, year, monthDay, hour, minute] = match;
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23",
  });
  const read = (inYear: string): Date | undefined => {
    const day = `${inYear}-${monthDay}`;
    return isCalendarDay(day)
      ? instantOf(Date.parse(`${day}T${hour}:${minute}:00Z`), format)
      : undefined;
  };
  if (year !== undefined) return read(year);
  const thisYear = new Date(
    wallClockMs(now.getTime(), format),
  ).getUTCFullYear();
  return Array.from({ length: YEARS_TO_SEARCH + 1 }, (_, index) =>
    read(String(thisYear + index)),
  ).find((at) => at !== undefined && at.getTime() > now.getTime());
}
