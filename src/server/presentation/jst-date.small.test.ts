import { describe, expect, test } from "bun:test";

import { jstPeriod, parseJstDay } from "@/server/presentation/jst-date";

describe("parseJstDay", () => {
  test("reads a date as midnight in JST", () => {
    expect(parseJstDay("2026-12-01")).toBe(
      Date.parse("2026-11-30T15:00:00.000Z"),
    );
  });

  test.each([
    ["a slash", "2026/12/01"],
    ["no padding", "2026-12-1"],
    ["a day that does not exist", "2026-02-30"],
    ["a time", "2026-12-01T00:00"],
    ["a two-digit year", "0026-12-01"],
  ])("refuses a value that is not a date in YYYY-MM-DD (%s)", (_case, text) => {
    expect(parseJstDay(text)).toBeUndefined();
  });
});

describe("jstPeriod", () => {
  test("starts at the first day and ends before the day after the last", () => {
    expect(jstPeriod("2026-12-01", "2026-12-06")).toEqual({
      since: new Date("2026-11-30T15:00:00.000Z"),
      until: new Date("2026-12-06T15:00:00.000Z"),
    });
  });

  test("leaves the end open when only the first day is given", () => {
    expect(jstPeriod("2026-12-01", undefined)).toEqual({
      since: new Date("2026-11-30T15:00:00.000Z"),
      until: null,
    });
  });

  test.each([
    ["the first day", "2026-02-30", undefined],
    ["the last day", undefined, "2026/12/01"],
  ])(
    "throws instead of leaving an end open when %s is not a date",
    (_case, since, until) => {
      expect(() => jstPeriod(since, until)).toThrow("not a date");
    },
  );

  test("leaves the ends open when no date is given", () => {
    expect(jstPeriod(undefined, undefined)).toEqual({
      since: null,
      until: null,
    });
  });
});
