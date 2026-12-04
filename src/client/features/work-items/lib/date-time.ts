const dateTimeFormat = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "long",
  timeStyle: "short",
});

/**
 * 日時を、日付と時刻で書く(`2026年12月4日 10:00`)。表示する場所の時間帯で書く。
 *
 * 詳細の属性(登録日時、更新日時)で使う。
 *
 * @param date 書く日時。
 * @returns 書いた文字列。
 */
export function formatDateTime(date: Date): string {
  return dateTimeFormat.format(date);
}

// 今年の日時の書き方。年を省き、時刻は `formatDateTime` と同じく、時を2桁にそろえない。
const IN_YEAR: Intl.DateTimeFormatOptions = {
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
};

const WITH_YEAR: Intl.DateTimeFormatOptions = {
  dateStyle: "long",
  timeStyle: "short",
};

/**
 * 日時を、今年なら年を省いて書く(`12月4日 10:00`)。ほかの年は、年を含めて書く(`2025年12月4日 10:00`)。
 *
 * 実行のタブの回の開始の日時で使う。見出しの添え書きを短くし、狭い幅でも1行に収めやすくするため。
 * 年は、書く時間帯で比べる。
 *
 * @param date 書く日時。
 * @param now 今の時刻。今年かを決めるのに使う。
 * @param timeZone 書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @returns 書いた文字列。
 */
export function formatDateTimeInYear(
  date: Date,
  now: Date,
  timeZone?: string,
): string {
  const zone = timeZone === undefined ? {} : { timeZone };
  const year = new Intl.DateTimeFormat("ja-JP", { year: "numeric", ...zone });
  const options = year.format(date) === year.format(now) ? IN_YEAR : WITH_YEAR;
  return new Intl.DateTimeFormat("ja-JP", { ...options, ...zone }).format(date);
}
