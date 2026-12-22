import { describe, expect, test } from "bun:test";

import {
  startAfterChoices,
  tomorrowMorning,
} from "@/client/features/work-items/lib/start-after-choices";

// 候補は、この端末の時間帯の日時なので、今の時刻も、期待する日時も、端末の時間帯で作る。
// 2026年12月22日は火曜である。
const TUESDAY = new Date(2026, 11, 22, 14, 30);

describe("startAfterChoices", () => {
  test("offers tonight, tomorrow morning and the next Monday morning", () => {
    expect(startAfterChoices(TUESDAY)).toEqual([
      { label: "今夜", at: new Date(2026, 11, 22, 21) },
      { label: "明日の朝", at: new Date(2026, 11, 23, 9) },
      { label: "次の月曜の朝", at: new Date(2026, 11, 28, 9) },
    ]);
  });

  test.each([
    ["just before 21:00", new Date(2026, 11, 22, 20, 59, 59), true],
    ["at 21:00", new Date(2026, 11, 22, 21), false],
    ["after 21:00", new Date(2026, 11, 22, 23, 59), false],
  ])("decides on tonight %s", (_case, now, offered) => {
    const labels = startAfterChoices(now).map((choice) => choice.label);

    expect(labels.includes("今夜")).toBe(offered);
  });

  test("leaves the next Monday out on Sunday, when tomorrow is that Monday", () => {
    expect(startAfterChoices(new Date(2026, 11, 27, 22))).toEqual([
      { label: "明日の朝", at: new Date(2026, 11, 28, 9) },
    ]);
  });

  test.each([
    ["Monday, a week later", new Date(2026, 11, 21, 8), 28],
    ["Saturday, two days later", new Date(2026, 11, 26, 8), 28],
  ])("finds the next Monday on %s", (_case, now, date) => {
    expect(startAfterChoices(now).at(-1)).toEqual({
      label: "次の月曜の朝",
      at: new Date(2026, 11, date, 9),
    });
  });
});

describe("tomorrowMorning", () => {
  test("crosses the end of the year", () => {
    expect(tomorrowMorning(new Date(2026, 11, 31, 23, 59))).toEqual(
      new Date(2027, 0, 1, 9),
    );
  });
});
