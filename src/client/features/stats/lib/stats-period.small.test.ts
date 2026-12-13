import { describe, expect, test } from "bun:test";

import {
  DEFAULT_STATS_PERIOD,
  parseStatsPeriod,
  periodSearchValue,
  STATS_PERIODS,
  statsRange,
} from "@/client/features/stats/lib/stats-period";

// 2026-12-13 12:00 JST。
const NOON_JST = Date.parse("2026-12-13T12:00:00+09:00");

describe("parseStatsPeriod", () => {
  test.each(STATS_PERIODS)("accepts a known period (%s)", (period) => {
    expect(parseStatsPeriod(period)).toBe(period);
  });

  test.each([
    ["unknown text", "30d"],
    ["a number", 7],
    ["nothing", undefined],
  ])(
    "returns undefined for a value that is not a period (%s)",
    (_case, value) => {
      expect(parseStatsPeriod(value)).toBeUndefined();
    },
  );
});

describe("DEFAULT_STATS_PERIOD", () => {
  test("is four weeks", () => {
    expect(DEFAULT_STATS_PERIOD).toBe("4w");
  });
});

describe("periodSearchValue", () => {
  test.each([
    ["7d", "7d"],
    ["12w", "12w"],
  ] as const)(
    "keeps a period that is not the default (%s)",
    (period, expected) => {
      expect(periodSearchValue(period)).toBe(expected);
    },
  );

  test("leaves the default period out of the URL", () => {
    expect(periodSearchValue(DEFAULT_STATS_PERIOD)).toBeUndefined();
  });

  test("leaves out a period that was not given", () => {
    expect(periodSearchValue(undefined)).toBeUndefined();
  });
});

describe("statsRange", () => {
  test("ends at today in JST and starts 6 days earlier for 7 days", () => {
    expect(statsRange("7d", NOON_JST)).toEqual({
      since: "2026-12-07",
      until: "2026-12-13",
      by: "day",
    });
  });

  test("splits 4 weeks into days", () => {
    expect(statsRange("4w", NOON_JST)).toEqual({
      since: "2026-11-16",
      until: "2026-12-13",
      by: "day",
    });
  });

  test("splits 12 weeks into weeks", () => {
    expect(statsRange("12w", NOON_JST)).toEqual({
      since: "2026-09-21",
      until: "2026-12-13",
      by: "week",
    });
  });

  test("takes today from the JST calendar, not from UTC", () => {
    // UTC ではまだ 12月13日だが、JST では 12月14日の 0:30。
    const justAfterMidnightJst = Date.parse("2026-12-14T00:30:00+09:00");
    expect(statsRange("7d", justAfterMidnightJst).until).toBe("2026-12-14");
  });

  test("crosses a year boundary", () => {
    const newYear = Date.parse("2027-01-02T10:00:00+09:00");
    expect(statsRange("7d", newYear).since).toBe("2026-12-27");
  });
});
