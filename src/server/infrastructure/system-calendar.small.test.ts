import { describe, expect, test } from "bun:test";

import { systemCalendar } from "@/server/infrastructure/system-calendar";

describe("systemCalendar", () => {
  test("reads a time as a day of this Mac", () => {
    expect(systemCalendar.dateOf(new Date(2026, 11, 23, 23, 59))).toEqual({
      year: 2026,
      month: 12,
      day: 23,
      weekday: 3,
    });
  });

  test("turns a day and a minute into a time", () => {
    const day = { year: 2026, month: 12, day: 23 };

    expect(systemCalendar.instantOf(day, 545)).toEqual(
      new Date(2026, 11, 23, 9, 5),
    );
  });

  test("goes on into the next month after the last day", () => {
    const day = { year: 2026, month: 12, day: 32 };

    expect(systemCalendar.instantOf(day, 0)).toEqual(new Date(2027, 0, 1));
  });
});
