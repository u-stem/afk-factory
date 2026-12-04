const dateTimeFormat = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "long",
  timeStyle: "short",
});

/**
 * 日時を、日付と時刻で書く(`2026年12月4日 10:00`)。表示する場所の時間帯で書く。
 *
 * 詳細の属性(登録日時、更新日時)と、実行のタブの回の開始の日時で使う。
 *
 * @param date 書く日時。
 * @returns 書いた文字列。
 */
export function formatDateTime(date: Date): string {
  return dateTimeFormat.format(date);
}
