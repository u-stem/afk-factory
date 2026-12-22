// 開始日時を付けるメニューの候補の日時。どれも、この端末の時間帯の、きりのよい時刻にする。

const EVENING_HOUR = 21;
const MORNING_HOUR = 9;
const DAYS_IN_WEEK = 7;
// `Date.getDay` の月曜。
const MONDAY = 1;

/** 開始日時の候補。`at` は、選ぶと付く日時。 */
export type StartAfterChoice = {
  readonly label: string;
  readonly at: Date;
};

// 日数を足すのは、24時間を足すのと違い、夏時間の境目でも、時刻がずれない。
function daysLater(now: Date, days: number, hour: number): Date {
  return new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + days,
    hour,
  );
}

/**
 * 明日の朝の日時を作る。日時を自分で指定するときの、初めの値にも使う。
 *
 * @param now 今の時刻。
 * @returns 明日の 9:00。
 */
export function tomorrowMorning(now: Date): Date {
  return daysLater(now, 1, MORNING_HOUR);
}

/**
 * 開始日時の候補を、早い順に並べる。
 *
 * 今夜は、21:00 になったら出さない。サーバーが、今より後の日時しか受けないため。
 * 次の月曜は、今日が月曜なら翌週の月曜である。明日が月曜なら、明日の朝と同じ日時になるので出さない。
 *
 * @param now 今の時刻。
 * @returns 候補。明日の朝は、いつもある。
 */
export function startAfterChoices(now: Date): readonly StartAfterChoice[] {
  const tonight = daysLater(now, 0, EVENING_HOUR);
  const daysToMonday =
    (MONDAY - now.getDay() + DAYS_IN_WEEK) % DAYS_IN_WEEK || DAYS_IN_WEEK;
  return [
    ...(now < tonight ? [{ label: "今夜", at: tonight }] : []),
    { label: "明日の朝", at: tomorrowMorning(now) },
    ...(daysToMonday > 1
      ? [
          {
            label: "次の月曜の朝",
            at: daysLater(now, daysToMonday, MORNING_HOUR),
          },
        ]
      : []),
  ];
}
