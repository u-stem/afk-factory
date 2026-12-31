import { describe, expect, test } from "bun:test";

import {
  failedInCi,
  nextDays,
  restoreSchedule,
  type Schedule,
  scheduledCheckHistoryValue,
  scheduledCheckRows,
  type ScheduledCheckSetting,
  scheduleErrors,
  toScheduleColumns,
} from "@/server/domain/scheduled-check";

const DAILY: Schedule = { cadence: "daily", minuteOfDay: 540 };
const WEEKLY: Schedule = { cadence: "weekly", weekday: 1, minuteOfDay: 540 };
const MONTHLY: Schedule = {
  cadence: "monthly",
  monthDay: 31,
  minuteOfDay: 540,
};
const SETTING: ScheduledCheckSetting = {
  id: "check-1",
  repositoryId: "r1",
  name: "audit",
  enabled: true,
  approvedCommand: "bun audit",
  schedule: WEEKLY,
  passGhLogin: false,
};
const AUDIT = { name: "audit", run: "bun audit", prompt: "Fix it" };

describe("scheduleErrors", () => {
  test.each<[string, Schedule]>([
    ["the first minute", { ...DAILY, minuteOfDay: 0 }],
    ["the last minute", { ...DAILY, minuteOfDay: 1439 }],
    ["Sunday", { ...WEEKLY, weekday: 0 }],
    ["Saturday", { ...WEEKLY, weekday: 6 }],
    ["the 1st", { ...MONTHLY, monthDay: 1 }],
    ["the 31st", MONTHLY],
  ])("accepts %s", (_case, schedule) => {
    expect(scheduleErrors(schedule)).toEqual([]);
  });

  test.each<[Schedule, string]>([
    [{ ...DAILY, minuteOfDay: 1440 }, "minuteOfDay"],
    [{ ...DAILY, minuteOfDay: -1 }, "minuteOfDay"],
    [{ ...DAILY, minuteOfDay: 0.5 }, "minuteOfDay"],
    [{ ...WEEKLY, weekday: 7 }, "weekday"],
    [{ ...WEEKLY, weekday: -1 }, "weekday"],
    [{ ...MONTHLY, monthDay: 0 }, "monthDay"],
    [{ ...MONTHLY, monthDay: 32 }, "monthDay"],
  ])("refuses %p", (schedule, field) => {
    expect(scheduleErrors(schedule)).toEqual([
      expect.objectContaining({ field, code: "out_of_range" }),
    ]);
  });
});

describe("restoreSchedule", () => {
  test.each([DAILY, WEEKLY, MONTHLY])(
    "reads back what was written (%p)",
    (schedule) => {
      expect(restoreSchedule(toScheduleColumns(schedule))).toEqual(schedule);
    },
  );

  test.each([
    { ...toScheduleColumns(DAILY), cadence: "hourly" },
    { ...toScheduleColumns(DAILY), minuteOfDay: 1440 },
    { ...toScheduleColumns(WEEKLY), weekday: null },
    { ...toScheduleColumns(MONTHLY), monthDay: null },
  ])("refuses %p", (columns) => {
    expect(restoreSchedule(columns)).toBeUndefined();
  });
});

describe("nextDays", () => {
  // 2026-12-23 は水曜。
  const wednesday = { year: 2026, month: 12, day: 23, weekday: 3 };

  test("gives today and tomorrow for every day", () => {
    expect(nextDays(DAILY, wednesday)).toEqual([
      { year: 2026, month: 12, day: 23 },
      { year: 2026, month: 12, day: 24 },
    ]);
  });

  test.each([
    [3, 23],
    [4, 24],
    [2, 29],
  ])("gives the next weekday %d, which may be today", (weekday, day) => {
    const [first, second] = nextDays({ ...WEEKLY, weekday }, wednesday);

    expect([first.day, second.day]).toEqual([day, day + 7]);
  });

  test("goes over the end of the year for a day of the month", () => {
    expect(nextDays(MONTHLY, wednesday)).toEqual([
      { year: 2026, month: 12, day: 31 },
      { year: 2027, month: 1, day: 31 },
    ]);
  });

  test.each([
    [2026, 1, 28],
    [2027, 1, 28],
    [2028, 1, 29],
    [2100, 1, 28],
    [2000, 1, 29],
    [2026, 3, 30],
  ])(
    "uses the last day of a month without the day (after %d-%d)",
    (year, month, last) => {
      const [, second] = nextDays(MONTHLY, { year, month, day: 5, weekday: 0 });

      expect(second).toEqual({ year, month: month + 1, day: last });
    },
  );
});

describe("scheduledCheckHistoryValue", () => {
  test("holds only the fields that the cadence uses, as text", () => {
    expect(scheduledCheckHistoryValue(SETTING)).toEqual({
      name: "audit",
      command: "bun audit",
      enabled: "true",
      cadence: "weekly",
      weekday: "1",
      minuteOfDay: "540",
      passGhLogin: "false",
    });
  });
});

describe("scheduledCheckRows", () => {
  const present = (...registrations: (typeof AUDIT)[]) =>
    ({ kind: "present", registrations }) as const;

  test("waits for the user on a registration without a setting", () => {
    expect(scheduledCheckRows(present(AUDIT), [])).toEqual([
      { state: "unset", name: "audit", registration: AUDIT, setting: null },
    ]);
  });

  test("is ready while the command is the approved one", () => {
    expect(
      scheduledCheckRows(present({ ...AUDIT, prompt: "Another" }), [SETTING]),
    ).toMatchObject([{ state: "ready", setting: SETTING }]);
  });

  test("tells that the command changed", () => {
    expect(
      scheduledCheckRows(present({ ...AUDIT, run: "true" }), [SETTING]),
    ).toMatchObject([{ state: "command_changed", setting: SETTING }]);
  });

  test("puts a setting without a registration after the registrations", () => {
    const other = { ...AUDIT, name: "contract" };

    expect(scheduledCheckRows(present(other), [SETTING])).toEqual([
      { state: "unset", name: "contract", registration: other, setting: null },
      {
        state: "not_in_config",
        name: "audit",
        registration: null,
        setting: SETTING,
      },
    ]);
  });

  test("has no rows for a repository without the file, unless something is set", () => {
    expect(scheduledCheckRows({ kind: "missing" }, [])).toEqual([]);
  });

  test("has no rows for a file without registrations", () => {
    expect(scheduledCheckRows(present(), [])).toEqual([]);
  });

  test.each([
    ["unread", "config_unread"],
    ["missing", "config_unreadable"],
    ["unreadable", "config_unreadable"],
    ["invalid", "config_invalid"],
  ] as const)(
    "keeps the settings without calling them gone when the file is %s",
    (kind, state) => {
      expect(scheduledCheckRows({ kind }, [SETTING])).toEqual([
        { state, name: "audit", registration: null, setting: SETTING },
      ]);
    },
  );

  test.each([
    ["unread", "config_unread"],
    ["unreadable", "config_unreadable"],
    ["invalid", "config_invalid"],
  ] as const)(
    "has one row for the repository when the file is %s and nothing is set",
    (kind, state) => {
      expect(scheduledCheckRows({ kind }, [])).toEqual([
        { state, name: null, registration: null, setting: null },
      ]);
    },
  );
});

describe("failedInCi", () => {
  test.each([
    ["the step that ran the command", "bun audit", ["Run bun audit"]],
    ["one of several steps", "bun audit", ["Run bun test", "Run bun audit"]],
    ["a command with spaces around it", " bun audit\n", ["Run bun audit"]],
  ])("finds %s", (_case, command, steps) => {
    expect(failedInCi(command, steps)).toBe(true);
  });

  test.each([
    ["no failed step", "bun audit", []],
    ["a longer command", "bun audit", ["Run bun audit --prod"]],
    ["a shorter command", "bun audit --prod", ["Run bun audit"]],
    ["a step with a name of its own", "bun audit", ["Audit"]],
    ["a command of two lines", "bun install\nbun audit", ["Run bun install"]],
  ])("does not take %s for it", (_case, command, steps) => {
    expect(failedInCi(command, steps)).toBe(false);
  });
});
