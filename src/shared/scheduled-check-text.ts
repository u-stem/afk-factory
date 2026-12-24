/** 曜日の1文字。並びは、日曜を 0 とする API の値と同じ。 */
export const WEEKDAY_NAMES = [
  "日",
  "月",
  "火",
  "水",
  "木",
  "金",
  "土",
] as const;

/**
 * 0時からの分を、時刻の文にする。
 *
 * @param minuteOfDay 0 から 1439。
 * @returns 「9:05」の形。
 */
export function minuteOfDayText(minuteOfDay: number): string {
  const minutes = String(minuteOfDay % 60).padStart(2, "0");
  return `${Math.floor(minuteOfDay / 60)}:${minutes}`;
}

/**
 * 定期の確認の、間隔と時刻の文。
 *
 * @param schedule 間隔、曜日か日、0時からの分。曜日と日は、間隔が使うものだけを読む。
 * @returns 「毎日 9:00」「毎週月曜 9:00」「毎月31日 9:00」。知らない間隔は、そのまま書く。
 */
export function scheduleText(schedule: {
  readonly cadence: string;
  readonly weekday?: number;
  readonly monthDay?: number;
  readonly minuteOfDay: number;
}): string {
  const time = minuteOfDayText(schedule.minuteOfDay);
  switch (schedule.cadence) {
    case "daily":
      return `毎日 ${time}`;
    case "weekly":
      return `毎週${WEEKDAY_NAMES[schedule.weekday ?? -1] ?? "？"}曜 ${time}`;
    case "monthly":
      return `毎月${schedule.monthDay ?? "？"}日 ${time}`;
    default:
      return `${schedule.cadence} ${time}`;
  }
}

/**
 * 設定の変更の履歴に残した、定期の確認の流し方を、1行の文にする。
 *
 * コマンドも書く。どのコマンドを認めたかを、後から読めるようにするため。
 *
 * @param value 履歴の値。どの欄も文字である。
 * @returns 1行の文。定期の確認の流し方でなければ undefined。
 */
export function scheduledCheckHistoryText(
  value: Readonly<Record<string, string>>,
): string | undefined {
  const { name, command, cadence, minuteOfDay, weekday, monthDay } = value;
  if (
    name === undefined ||
    command === undefined ||
    cadence === undefined ||
    minuteOfDay === undefined
  ) {
    return undefined;
  }
  const schedule = scheduleText({
    cadence,
    minuteOfDay: Number(minuteOfDay),
    ...(weekday !== undefined && { weekday: Number(weekday) }),
    ...(monthDay !== undefined && { monthDay: Number(monthDay) }),
  });
  return [
    `${name}: ${value["enabled"] === "true" ? "入" : "切"}`,
    schedule,
    value["passGhLogin"] === "true"
      ? "gh のログインを渡す"
      : "gh のログインを渡さない",
    `コマンド ${command}`,
  ].join("、");
}
