const TIME_FORMAT = new Intl.DateTimeFormat("ja-JP", {
  hour: "numeric",
  minute: "2-digit",
  hourCycle: "h23",
});

const DATE_FORMAT = new Intl.DateTimeFormat("ja-JP", {
  month: "long",
  day: "numeric",
});

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * 上限が解ける時刻を、読みやすく書く。
 *
 * 今日のうちなら時刻だけ(`9:05`)、別の日なら日付を添える(`12月5日 9:05`)。表示する場所の時間帯で書く。
 *
 * @param at 解ける時刻。
 * @param now 今の時刻。`at` が今日かどうかの判断に使う。
 * @returns 書いた文字列。
 */
export function formatResetTime(at: Date, now: Date): string {
  const time = TIME_FORMAT.format(at);
  return isSameDay(at, now) ? time : `${DATE_FORMAT.format(at)} ${time}`;
}
