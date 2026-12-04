import { describe, expect, test } from "bun:test";

import {
  formatDateInYear,
  formatDateTime,
  formatDateTimeInYear,
} from "@/client/features/work-items/lib/date-time";

describe("formatDateTime", () => {
  test("writes the date with the year", () => {
    // 正午の UTC は、どの時間帯でも同じ日になる。
    const text = formatDateTime(new Date("2026-06-15T12:00:00.000Z"));

    expect(text.startsWith("2026年6月15日 ")).toBe(true);
  });
});

describe("formatDateTimeInYear", () => {
  test.each([
    [
      "same year",
      "2026-12-04T01:00:00.000Z",
      "2026-12-04T03:00:00.000Z",
      "Asia/Tokyo",
      "12月4日 10:00",
    ],
    [
      "another year",
      "2025-12-04T01:00:00.000Z",
      "2026-12-04T03:00:00.000Z",
      "Asia/Tokyo",
      "2025年12月4日 10:00",
    ],
    [
      "new year already in Tokyo",
      "2026-12-31T16:00:00.000Z",
      "2027-01-01T03:00:00.000Z",
      "Asia/Tokyo",
      "1月1日 1:00",
    ],
    [
      "still the old year in UTC",
      "2026-12-31T16:00:00.000Z",
      "2027-01-01T03:00:00.000Z",
      "UTC",
      "2026年12月31日 16:00",
    ],
  ])(
    "leaves out the year only within the current year (%s)",
    (_case, date, now, timeZone, expected) => {
      expect(
        formatDateTimeInYear(new Date(date), new Date(now), timeZone),
      ).toBe(expected);
    },
  );

  test.each([
    ["same year", "2026-06-15T12:00:00.000Z", false],
    ["another year", "2025-06-15T12:00:00.000Z", true],
  ])(
    "uses the local time zone when none is given (%s)",
    (_case, date, withYear) => {
      const text = formatDateTimeInYear(
        new Date(date),
        new Date("2026-06-15T12:00:00.000Z"),
      );

      expect(text.includes("年")).toBe(withYear);
    },
  );
});

describe("formatDateInYear", () => {
  test.each([
    [
      "same year",
      "2026-12-04T01:00:00.000Z",
      "2026-12-04T03:00:00.000Z",
      "Asia/Tokyo",
      "12/04",
    ],
    [
      "another year",
      "2025-12-04T01:00:00.000Z",
      "2026-12-04T03:00:00.000Z",
      "Asia/Tokyo",
      "2025/12/04",
    ],
    [
      "new year already in Tokyo",
      "2026-12-31T16:00:00.000Z",
      "2027-01-01T03:00:00.000Z",
      "Asia/Tokyo",
      "01/01",
    ],
    [
      "still the old year in UTC",
      "2026-12-31T16:00:00.000Z",
      "2027-01-01T03:00:00.000Z",
      "UTC",
      "2026/12/31",
    ],
  ])(
    "leaves out the year only within the current year (%s)",
    (_case, date, now, timeZone, expected) => {
      expect(formatDateInYear(new Date(date), new Date(now), timeZone)).toBe(
        expected,
      );
    },
  );
});
