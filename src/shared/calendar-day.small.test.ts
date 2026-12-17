import { describe, expect, test } from "bun:test";

import {
  isCalendarDay,
  JST_OFFSET_MS,
  JST_TIME_ZONE,
  jstDayNoon,
  jstDayOf,
  jstDayStart,
} from "@/shared/calendar-day";

describe("JST_OFFSET_MS", () => {
  test("is nine hours", () => {
    expect(JST_OFFSET_MS).toBe(9 * 60 * 60 * 1000);
  });

  test("matches the offset the time zone name stands for", () => {
    const utcMidnight = Date.UTC(2026, 11, 17);
    const jstClock = new Intl.DateTimeFormat("en-GB", {
      timeZone: JST_TIME_ZONE,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(new Date(utcMidnight));
    expect(jstClock).toBe("09");
  });
});

describe("isCalendarDay", () => {
  test.each([
    ["an ordinary day", "2026-12-17"],
    ["the first day of the year", "2026-01-01"],
    ["the last day of the year", "2026-12-31"],
    ["Feb 29 in a leap year", "2024-02-29"],
    ["Feb 29 in a century leap year", "2000-02-29"],
  ])("accepts %s", (_case, text) => {
    expect(isCalendarDay(text)).toBe(true);
  });

  test.each([
    ["Feb 29 in a common year", "2026-02-29"],
    ["Feb 29 in a century common year", "1900-02-29"],
    ["Feb 30", "2026-02-30"],
    ["April 31", "2026-04-31"],
    ["month 13", "2026-13-01"],
    ["month 00", "2026-00-10"],
    ["day 00", "2026-12-00"],
    ["day 32", "2026-12-32"],
    ["year 0099", "0099-01-01"],
    ["year 0000", "0000-01-01"],
    ["slashes", "2026/12/17"],
    ["no zero padding", "2026-1-5"],
    ["a trailing time", "2026-12-17T00:00:00"],
    ["a leading space", " 2026-12-17"],
    ["a five digit year", "12026-12-17"],
    ["an empty string", ""],
  ])("rejects %s", (_case, text) => {
    expect(isCalendarDay(text)).toBe(false);
  });
});

describe("jstDayOf", () => {
  test.each([
    ["just before JST midnight", "2026-12-16T14:59:59.999Z", "2026-12-16"],
    ["at JST midnight", "2026-12-16T15:00:00.000Z", "2026-12-17"],
    ["at UTC midnight", "2026-12-17T00:00:00.000Z", "2026-12-17"],
    ["across the new year", "2026-12-31T15:00:00.000Z", "2027-01-01"],
    ["the epoch", "1970-01-01T00:00:00.000Z", "1970-01-01"],
  ])("tells the JST day %s", (_case, instant, expected) => {
    expect(jstDayOf(Date.parse(instant))).toBe(expected);
  });
});

describe("jstDayStart", () => {
  test("is midnight JST, which is 15:00 UTC the day before", () => {
    expect(jstDayStart("2026-12-17").toISOString()).toBe(
      "2026-12-16T15:00:00.000Z",
    );
  });
});

describe("jstDayNoon", () => {
  test("is noon JST, which is 03:00 UTC the same day", () => {
    expect(jstDayNoon("2026-12-17").toISOString()).toBe(
      "2026-12-17T03:00:00.000Z",
    );
  });
});
