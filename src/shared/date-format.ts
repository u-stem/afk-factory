/**
 * 画面に出す日付と時刻の書き方。決まりは `docs/ui/principles.md` の「日付と時刻」にある。
 *
 * 日付は `12月4日`、時刻は `9:05`、日付と時刻は空白1つで区切る。年は、書く時間帯で今年でなければ書く。
 * どの画面の日付も、この書き方に揃える。
 */

// 時間帯ごとに、書式を作り直さない。
const formats = new Map<string | undefined, Intl.DateTimeFormat>();

const PART_TYPES = ["year", "month", "day", "hour", "minute"] as const;

type PartType = (typeof PART_TYPES)[number];

type Parts = Readonly<Record<PartType, string>>;

function isPartType(type: string): type is PartType {
  return PART_TYPES.some((known) => known === type);
}

// 書く時間帯での、年、月、日、時、分。月、日、時は 0 を詰めず、分は2桁にする(`Intl` が整える)。
function partsOf(date: Date, timeZone: string | undefined): Parts {
  let format = formats.get(timeZone);
  if (format === undefined) {
    format = new Intl.DateTimeFormat("ja-JP", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formats.set(timeZone, format);
  }
  const found: Record<PartType, string> = {
    year: "",
    month: "",
    day: "",
    hour: "",
    minute: "",
  };
  for (const part of format.formatToParts(date)) {
    if (isPartType(part.type)) found[part.type] = part.value;
  }
  return found;
}

function dateText(parts: Parts, nowParts: Parts): string {
  const monthDay = `${parts.month}月${parts.day}日`;
  return parts.year === nowParts.year ? monthDay : `${parts.year}年${monthDay}`;
}

function timeText(parts: Parts): string {
  return `${parts.hour}:${parts.minute}`;
}

/**
 * 日付を書く(`12月4日`)。今年でなければ、年を添える(`2025年12月4日`)。
 *
 * @param date 書く日時。
 * @param now 今の時刻。今年かを決めるのに使う。
 * @param timeZone 書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。年は、この時間帯で比べる。
 * @returns 書いた文字列。
 */
export function formatDate(date: Date, now: Date, timeZone?: string): string {
  return dateText(partsOf(date, timeZone), partsOf(now, timeZone));
}

/**
 * 日付と時刻を書く(`12月4日 9:05`)。今年でなければ、年を添える(`2025年12月4日 9:05`)。
 *
 * 何かが起きた日時(登録、更新、回の開始、確かめ)に使う。起きた日時は、いつも日付を含める。
 *
 * @param date 書く日時。
 * @param now 今の時刻。今年かを決めるのに使う。
 * @param timeZone 書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。年は、この時間帯で比べる。
 * @returns 書いた文字列。
 */
export function formatDateTime(
  date: Date,
  now: Date,
  timeZone?: string,
): string {
  const parts = partsOf(date, timeZone);
  return `${dateText(parts, partsOf(now, timeZone))} ${timeText(parts)}`;
}

/**
 * これから来る時刻(上限の解除、再開)と、離席の期間と要約の行の時刻を書く。今日のうちなら、時刻だけ書く(`9:05`)。
 *
 * 知りたいのは、あとどれだけ待つかか、今日の中でいつ起きたかであるため、今日なら日付を省く。今日でなければ `formatDateTime` と同じ。
 * 今日かどうかは、書く時間帯で決める。
 *
 * @param at 解ける時刻。
 * @param now 今の時刻。`at` が今日かどうかと、今年かの判断に使う。
 * @param timeZone 書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 * @returns 書いた文字列。
 */
export function formatReleaseTime(
  at: Date,
  now: Date,
  timeZone?: string,
): string {
  const parts = partsOf(at, timeZone);
  const nowParts = partsOf(now, timeZone);
  const today =
    parts.year === nowParts.year &&
    parts.month === nowParts.month &&
    parts.day === nowParts.day;
  return today
    ? timeText(parts)
    : `${dateText(parts, nowParts)} ${timeText(parts)}`;
}
