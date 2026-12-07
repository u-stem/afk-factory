import { describe, expect, test } from "bun:test";

import {
  formatDate,
  formatDateTime,
  formatReleaseTime,
} from "@/client/lib/date-format";

const TOKYO = "Asia/Tokyo";

// 東京の 2026年12月4日 12:00。
const NOW = new Date("2026-12-04T03:00:00.000Z");

describe("formatDate", () => {
  test.each([
    ["this year", "2026-06-15T03:00:00.000Z", "6月15日"],
    ["the same day as now", "2026-12-04T03:00:00.000Z", "12月4日"],
    ["a day without zero padding", "2026-01-05T03:00:00.000Z", "1月5日"],
    ["a past year", "2025-12-04T03:00:00.000Z", "2025年12月4日"],
    ["a future year", "2027-01-03T03:00:00.000Z", "2027年1月3日"],
  ])("writes %s", (_case, date, expected) => {
    expect(formatDate(new Date(date), NOW, TOKYO)).toBe(expected);
  });

  test("compares the year in the time zone it writes in", () => {
    // 2026-12-31 16:00 UTC は、東京では 2027年1月1日。
    const date = new Date("2026-12-31T16:00:00.000Z");

    expect(formatDate(date, NOW, TOKYO)).toBe("2027年1月1日");
  });

  test("keeps the year out of a date that is this year in that time zone", () => {
    const date = new Date("2026-12-31T16:00:00.000Z");

    expect(formatDate(date, NOW, "UTC")).toBe("12月31日");
  });

  test("takes the year of now in the same time zone", () => {
    // 2025-12-31 16:00 UTC は、東京では 2026年だが、UTC では 2025年。
    const now = new Date("2025-12-31T16:00:00.000Z");
    const date = new Date("2026-06-01T03:00:00.000Z");

    expect([
      formatDate(date, now, TOKYO),
      formatDate(date, now, "UTC"),
    ]).toEqual(["6月1日", "2026年6月1日"]);
  });

  test("writes in the display time zone when none is given", () => {
    const date = new Date(2026, 11, 4, 9, 5);

    expect(formatDate(date, new Date(2026, 5, 1))).toBe("12月4日");
  });
});

describe("formatDateTime", () => {
  test.each([
    ["this year", "2026-06-15T04:05:00.000Z", "6月15日 13:05"],
    [
      "a morning hour without padding",
      "2026-12-04T00:05:00.000Z",
      "12月4日 9:05",
    ],
    ["midnight", "2026-12-03T15:05:00.000Z", "12月4日 0:05"],
    ["a minute with padding", "2026-12-04T03:00:00.000Z", "12月4日 12:00"],
    ["a past year", "2025-12-04T00:05:00.000Z", "2025年12月4日 9:05"],
    ["a future year", "2027-01-03T00:05:00.000Z", "2027年1月3日 9:05"],
  ])("writes %s", (_case, date, expected) => {
    expect(formatDateTime(new Date(date), NOW, TOKYO)).toBe(expected);
  });

  test("separates the date and the time with one space", () => {
    const text = formatDateTime(
      new Date("2026-12-04T00:05:00.000Z"),
      NOW,
      TOKYO,
    );

    expect(text.split(" ")).toEqual(["12月4日", "9:05"]);
  });

  test("writes in the display time zone when none is given", () => {
    const date = new Date(2026, 11, 4, 9, 5);

    expect(formatDateTime(date, new Date(2026, 5, 1))).toBe("12月4日 9:05");
  });
});

describe("formatReleaseTime", () => {
  test("writes only the time for a moment later today", () => {
    const at = new Date("2026-12-04T10:05:00.000Z");

    expect(formatReleaseTime(at, NOW, TOKYO)).toBe("19:05");
  });

  test("writes the time without padding the hour", () => {
    const at = new Date("2026-12-04T00:05:00.000Z");

    expect(formatReleaseTime(at, NOW, TOKYO)).toBe("9:05");
  });

  test("adds the date for a moment on another day", () => {
    const at = new Date("2026-12-04T15:05:00.000Z");

    expect(formatReleaseTime(at, NOW, TOKYO)).toBe("12月5日 0:05");
  });

  test("adds the year for a moment in another year", () => {
    const at = new Date("2027-01-03T00:05:00.000Z");

    expect(formatReleaseTime(at, NOW, TOKYO)).toBe("2027年1月3日 9:05");
  });

  test("does not treat the same month and day of another year as today", () => {
    const at = new Date("2027-12-04T00:05:00.000Z");

    expect(formatReleaseTime(at, NOW, TOKYO)).toBe("2027年12月4日 9:05");
  });

  test("decides today in the time zone it writes in", () => {
    // 東京では 12月5日 0:30、UTC では 12月4日 15:30。
    const at = new Date("2026-12-04T15:30:00.000Z");

    expect([
      formatReleaseTime(at, NOW, TOKYO),
      formatReleaseTime(at, NOW, "UTC"),
    ]).toEqual(["12月5日 0:30", "15:30"]);
  });

  test("writes in the display time zone when none is given", () => {
    const now = new Date(2026, 11, 4, 8, 0);

    expect(formatReleaseTime(new Date(2026, 11, 4, 9, 5), now)).toBe("9:05");
  });
});
