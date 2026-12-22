import { describe, expect, test } from "bun:test";

import { parseLocalDateTime } from "@/cli/lib/local-date-time";

// 東京では 2026年12月22日 9:00。
const NOW = new Date("2026-12-22T00:00:00.000Z");

function parsed(text: string, timeZone: string | undefined = "Asia/Tokyo") {
  return parseLocalDateTime(text, NOW, timeZone)?.toISOString();
}

describe("parseLocalDateTime", () => {
  test.each([
    ["a full date", "2026-12-24 17:00", "2026-12-24T08:00:00.000Z"],
    ["spaces around", " 2026-12-24  17:00 ", "2026-12-24T08:00:00.000Z"],
    ["a past date with a year", "2025-01-01 00:00", "2024-12-31T15:00:00.000Z"],
    [
      "a day still to come this year",
      "12-24 17:00",
      "2026-12-24T08:00:00.000Z",
    ],
    ["a day that passed this year", "12-21 17:00", "2027-12-21T08:00:00.000Z"],
    ["a later time today", "12-22 09:01", "2026-12-22T00:01:00.000Z"],
    ["the very minute", "12-22 09:00", "2027-12-22T00:00:00.000Z"],
    ["the next leap day", "02-29 09:00", "2028-02-29T00:00:00.000Z"],
  ])("reads %s", (_case, text, expected) => {
    expect(parsed(text)).toBe(expected);
  });

  test("takes the year of the time zone when the year is left out", () => {
    const at = parseLocalDateTime(
      "01-01 08:00",
      new Date("2026-12-31T16:00:00.000Z"),
      "Asia/Tokyo",
    );

    expect(at?.toISOString()).toBe("2026-12-31T23:00:00.000Z");
  });

  test.each([
    [
      "before the clocks change",
      "2027-03-14 01:59",
      "2027-03-14T06:59:00.000Z",
    ],
    ["after the clocks change", "2027-03-14 03:00", "2027-03-14T07:00:00.000Z"],
    ["the hour that is skipped", "2027-03-14 02:30", undefined],
  ])("follows the summer time (%s)", (_case, text, expected) => {
    expect(parsed(text, "America/New_York")).toBe(expected);
  });

  test("reads in the time zone of this machine when none is given", () => {
    expect(parseLocalDateTime("2026-12-24 17:00", NOW, undefined)).toEqual(
      new Date(2026, 11, 24, 17, 0),
    );
  });

  test.each([
    ["a word", "tomorrow"],
    ["no time", "2026-12-24"],
    ["a day not in the calendar", "2026-02-30 10:00"],
    ["a day in no year", "02-30 10:00"],
    ["an hour not on the clock", "2026-12-24 24:00"],
    ["a minute not on the clock", "2026-12-24 10:60"],
    ["an offset", "2026-12-24 17:00+09:00"],
  ])("reads nothing from %s", (_case, text) => {
    expect(parsed(text)).toBeUndefined();
  });
});
