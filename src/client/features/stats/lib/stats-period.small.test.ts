import { describe, expect, test } from "bun:test";

import {
  DEFAULT_STATS_PERIOD,
  parseStatsPeriod,
  periodChangeHandler,
  periodSearchValue,
  readStatsSearch,
  STATS_PERIODS,
  statsConditionKey,
  statsConditionOf,
  statsRange,
  statsSearchOf,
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

describe("periodChangeHandler", () => {
  test("passes a known period to the callback", () => {
    const seen: string[] = [];
    periodChangeHandler((period) => seen.push(period))("12w");
    expect(seen).toEqual(["12w"]);
  });

  test("ignores a value that is not a period", () => {
    const seen: string[] = [];
    periodChangeHandler((period) => seen.push(period))("bogus");
    expect(seen).toEqual([]);
  });
});

describe("readStatsSearch", () => {
  test("reads a period that is not the default", () => {
    expect(readStatsSearch({ period: "7d" }).period).toBe("7d");
  });

  test("reads an unknown period as the default, which is left out", () => {
    expect(readStatsSearch({ period: "bogus" }).period).toBeUndefined();
  });

  test("leaves out the default period written by hand", () => {
    expect(readStatsSearch({ period: "4w" }).period).toBeUndefined();
  });

  test("reads a missing period as the default", () => {
    expect(readStatsSearch({}).period).toBeUndefined();
  });

  test("keeps the key even when it is undefined so that the router drops the raw value", () => {
    expect("period" in readStatsSearch({ period: "bogus" })).toBe(true);
  });
});

describe("statsConditionOf", () => {
  test("opens the default period without narrowing when nothing is written", () => {
    expect(statsConditionOf(readStatsSearch({}))).toEqual({
      period: "4w",
      product: undefined,
      repository: undefined,
    });
  });

  test.each([
    { period: "7d" },
    { product: "none" },
    { period: "12w", product: "none", repository: "a/b" },
  ])("comes back to the same search (%j)", (search) => {
    const read = readStatsSearch(search);
    expect(statsSearchOf(statsConditionOf(read))).toEqual(read);
  });
});

describe("statsConditionKey", () => {
  test("does not tell a missing value from undefined", () => {
    expect(statsConditionKey({ period: "4w" })).toBe(
      statsConditionKey({
        period: "4w",
        product: undefined,
        repository: undefined,
      }),
    );
  });

  test("differs for every part of the condition", () => {
    const keys = [
      { period: "4w" as const },
      { period: "7d" as const },
      { period: "4w" as const, product: "none" },
      { period: "4w" as const, repository: "none" },
      { period: "4w" as const, product: "none", repository: "none" },
    ].map(statsConditionKey);
    expect(new Set(keys).size).toBe(keys.length);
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
