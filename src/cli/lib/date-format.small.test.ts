import { describe, expect, test } from "bun:test";

import {
  formatDate,
  formatDateTime,
  formatReleaseTime,
} from "@/cli/lib/date-format";
import {
  formatDate as clientFormatDate,
  formatDateTime as clientFormatDateTime,
  formatReleaseTime as clientFormatReleaseTime,
} from "@/client/lib/date-format";

const NOW = new Date("2026-12-07T03:30:00Z");

// 年の境目、日の境目、今年でない年、同じ日。
const DATES = [
  new Date("2026-12-07T03:35:00Z"),
  new Date("2026-12-07T14:59:00Z"),
  new Date("2026-12-07T15:01:00Z"),
  new Date("2026-12-31T15:00:00Z"),
  new Date("2025-01-01T00:05:00Z"),
  new Date("2027-06-30T23:59:00Z"),
];

const ZONES = ["Asia/Tokyo", "UTC", "America/Los_Angeles"];

const CASES = ZONES.flatMap((zone) =>
  DATES.map((date): [string, Date, string] => [
    `${zone} ${date.toISOString()}`,
    date,
    zone,
  ]),
);

// 画面の書き方との食い違いを防ぐ。
describe("the CLI date formats", () => {
  test.each(CASES)(
    "write a date as the screen does (%s)",
    (_case, date, zone) => {
      expect(formatDate(date, NOW, zone)).toBe(
        clientFormatDate(date, NOW, zone),
      );
    },
  );

  test.each(CASES)(
    "write a date and time as the screen does (%s)",
    (_case, date, zone) => {
      expect(formatDateTime(date, NOW, zone)).toBe(
        clientFormatDateTime(date, NOW, zone),
      );
    },
  );

  test.each(CASES)(
    "write a coming time as the screen does (%s)",
    (_case, date, zone) => {
      expect(formatReleaseTime(date, NOW, zone)).toBe(
        clientFormatReleaseTime(date, NOW, zone),
      );
    },
  );
});

describe("formatDateTime", () => {
  test("leaves out the year for this year", () => {
    expect(
      formatDateTime(new Date("2026-12-04T00:05:00Z"), NOW, "Asia/Tokyo"),
    ).toBe("12月4日 9:05");
  });
});

describe("formatDate", () => {
  test("adds the year for another year", () => {
    expect(
      formatDate(new Date("2025-12-04T00:05:00Z"), NOW, "Asia/Tokyo"),
    ).toBe("2025年12月4日");
  });
});

describe("formatReleaseTime", () => {
  test("writes only the time for today", () => {
    expect(
      formatReleaseTime(new Date("2026-12-07T05:05:00Z"), NOW, "Asia/Tokyo"),
    ).toBe("14:05");
  });
});
