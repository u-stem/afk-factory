import { describe, expect, test } from "bun:test";

import {
  minuteOfDayText,
  scheduledCheckCountsText,
  scheduledCheckHistoryText,
  scheduleText,
} from "@/shared/scheduled-check-text";

describe("minuteOfDayText", () => {
  test.each([
    [0, "0:00"],
    [545, "9:05"],
    [1439, "23:59"],
  ])("writes %d", (minute, expected) => {
    expect(minuteOfDayText(minute)).toBe(expected);
  });
});

describe("scheduleText", () => {
  test.each([
    [{ cadence: "daily", minuteOfDay: 540 }, "毎日 9:00"],
    [{ cadence: "weekly", weekday: 0, minuteOfDay: 540 }, "毎週日曜 9:00"],
    [{ cadence: "weekly", weekday: 6, minuteOfDay: 540 }, "毎週土曜 9:00"],
    [{ cadence: "monthly", monthDay: 31, minuteOfDay: 0 }, "毎月31日 0:00"],
    // 新しいサーバーの値を、古い画面と CLI が読んでも、落とさない。
    [{ cadence: "weekly", minuteOfDay: 0 }, "毎週？曜 0:00"],
    [{ cadence: "monthly", minuteOfDay: 0 }, "毎月？日 0:00"],
    [{ cadence: "hourly", minuteOfDay: 0 }, "hourly 0:00"],
  ])("writes %p", (schedule, expected) => {
    expect(scheduleText(schedule)).toBe(expected);
  });
});

describe("scheduledCheckCountsText", () => {
  test("puts the counts in one order, whatever order they come in", () => {
    expect(
      scheduledCheckCountsText([
        { outcome: "cannot_run", count: 1 },
        { outcome: "item_added", count: 2 },
        { outcome: "passed", count: 10 },
      ]),
    ).toBe("問題なし: 10件 · タスクを追加した: 2件 · 実行できなかった: 1件");
  });
});

describe("scheduledCheckHistoryText", () => {
  const VALUE = {
    name: "audit",
    command: "bun audit",
    enabled: "true",
    cadence: "weekly",
    weekday: "1",
    minuteOfDay: "540",
    passGhLogin: "false",
  };

  test("writes the command that was approved", () => {
    expect(scheduledCheckHistoryText(VALUE)).toBe(
      "audit: 有効、毎週月曜 9:00、GitHub の認証情報を渡さない、コマンド bun audit",
    );
  });

  test("writes that it is disabled and gets the login of gh", () => {
    const { weekday: _weekday, ...rest } = VALUE;

    expect(
      scheduledCheckHistoryText({
        ...rest,
        enabled: "false",
        cadence: "monthly",
        monthDay: "3",
        passGhLogin: "true",
      }),
    ).toBe(
      "audit: 無効、毎月3日 9:00、GitHub の認証情報を渡す、コマンド bun audit",
    );
  });

  test.each(["name", "command", "cadence", "minuteOfDay"])(
    "is not for a value without %s",
    (field) => {
      const value = Object.fromEntries(
        Object.entries(VALUE).filter(([key]) => key !== field),
      );

      expect(scheduledCheckHistoryText(value)).toBeUndefined();
    },
  );
});
