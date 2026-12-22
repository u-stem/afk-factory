// 開始日時を、カレンダーの日と時刻から組み立てる。値の形は、`startAfterInputOf` の値(`2026-12-24T17:00`)で、空の文字列は、付けていないことを表す。
// 日と時刻は、どれもこの端末の時間帯で読む。

import { startAfterInputOf } from "@/client/features/work-items/lib/start-after-input";
import { formatDate } from "@/shared/date-format";
import { START_AFTER_MAX_DAYS } from "@/shared/start-after-text";

// 初めて日を選んだときの時刻。候補の「明日の朝」と同じにする。
const DEFAULT_HOUR = 9;

const weekdayFormat = new Intl.DateTimeFormat("ja-JP", { weekday: "short" });

function dayOf(date: Date, daysLater = 0): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + daysLater,
  );
}

function at(day: Date, hour: number, minute: number): Date {
  return new Date(
    day.getFullYear(),
    day.getMonth(),
    day.getDate(),
    hour,
    minute,
  );
}

/**
 * 開始日時の値を、日時として読む。
 *
 * @param value 開始日時の値。
 * @returns 日時。付けていないか、日時として読めなければ undefined。
 */
export function startAfterDate(value: string): Date | undefined {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * 付けた開始日時を、引き金に出す文にする(`12月23日（水） 9:00`)。
 *
 * @param value 開始日時の値。
 * @param now 今の時刻。今年でなければ、年を添える。
 * @returns 文。日時として読めない値は、付けていないように見せず、そのまま返す。
 */
export function startAfterLabel(value: string, now: Date): string {
  const date = startAfterDate(value);
  if (date === undefined) return value;
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${formatDate(date, now)}（${weekdayFormat.format(date)}） ${date.getHours()}:${minutes}`;
}

/**
 * カレンダーで選べる日の範囲を決める。
 *
 * 最後の日は、サーバーが受ける上限の1日前にする。上限の日は、今より遅い時刻を付けると断られるため。
 *
 * @param now 今の時刻。
 * @returns 選べる最初の日と最後の日(どちらも含む)。今日のうちに、これから来る分が残っていなければ、明日から始める。
 */
export function selectableDays(now: Date): {
  readonly first: Date;
  readonly last: Date;
} {
  return {
    first: dayOf(now, now < at(now, 23, 59) ? 0 : 1),
    last: dayOf(now, START_AFTER_MAX_DAYS - 1),
  };
}

/**
 * カレンダーで選んだ日を、開始日時の値にする。
 *
 * 時刻は、付けてある時刻を保ち、付けていなければ 9:00 にする。
 * それが今日のもう過ぎた時刻なら、サーバーに必ず断られるので、次の正時にする。次の正時が明日になるなら、今日の最後の 23:59 にする。
 *
 * @param day 選んだ日。
 * @param value 今の開始日時の値。
 * @param now 今の時刻。
 * @returns 新しい開始日時の値。
 */
export function pickDay(day: Date, value: string, now: Date): string {
  const current = startAfterDate(value);
  const kept = at(
    day,
    current?.getHours() ?? DEFAULT_HOUR,
    current?.getMinutes() ?? 0,
  );
  const passedToday =
    dayOf(day).getTime() === dayOf(now).getTime() && kept <= now;
  if (!passedToday) return startAfterInputOf(kept.toISOString());
  const nextHour = at(now, now.getHours() + 1, 0);
  const soonest =
    nextHour.getDate() === now.getDate() ? nextHour : at(now, 23, 59);
  return startAfterInputOf(soonest.toISOString());
}

/**
 * 開始日時の値から、時刻の欄の値を取り出す。
 *
 * @param value 開始日時の値。
 * @returns `HH:mm`。日時として読めなければ空の文字列。
 */
export function timeOf(value: string): string {
  return startAfterDate(value) === undefined ? "" : value.slice(-5);
}

/**
 * 開始日時の、時刻だけを替える。
 *
 * @param value 今の開始日時の値。
 * @param time 時刻の欄の値(`HH:mm`)。途中まで消した欄は、空の文字列になる。
 * @returns 新しい開始日時の値。時刻が空なら、前の値のまま。
 */
export function withTime(value: string, time: string): string {
  return time === "" ? value : `${value.slice(0, -5)}${time}`;
}
