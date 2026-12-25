import type { ScheduledCheckCount } from "@/shared/api-types";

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

/**
 * 定期の確認の結果の語。並びは、件数を並べる順(`scheduledCheckCountsText`)である。
 *
 * `problem` と `failed` は、作業項目を足さなかった前の版が残した結果である。
 */
export const SCHEDULED_CHECK_OUTCOME_TEXTS = {
  passed: "問題なし",
  item_added: "作業項目を足した",
  previous_open: "前の項目が終わっていない",
  same_as_declined: "前に見送った問題と同じ",
  problem: "問題あり",
  unverified: "確かめられなかった",
  cannot_run: "動かせない",
  interrupted: "途切れた",
  failed: "失敗",
} as const satisfies Record<ScheduledCheckCount["outcome"], string>;

/**
 * 結果ごとの件数を、1行の文にする。
 *
 * @param counts 結果ごとの件数。順は問わない。
 * @returns 「問題なし：2件 · 作業項目を足した：1件」の形。
 */
export function scheduledCheckCountsText(
  counts: readonly ScheduledCheckCount[],
): string {
  return Object.entries(SCHEDULED_CHECK_OUTCOME_TEXTS)
    .flatMap(([outcome, text]) =>
      counts
        .filter((each) => each.outcome === outcome)
        .map(({ count }) => `${text}：${count}件`),
    )
    .join(" · ");
}
