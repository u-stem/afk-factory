import { describe, expect, test } from "bun:test";

import {
  jstDayOf,
  MAX_SERIES_BUCKETS,
  splitDays,
} from "@/server/domain/metrics-series";

describe("splitDays by day", () => {
  test("cuts one bucket for a single day", () => {
    expect(splitDays("2026-12-06", "2026-12-06", "day")).toEqual({
      ok: true,
      value: [{ since: "2026-12-06", until: "2026-12-06" }],
    });
  });

  test("cuts one bucket for each day across a month boundary", () => {
    expect(splitDays("2026-11-30", "2026-12-02", "day")).toEqual({
      ok: true,
      value: [
        { since: "2026-11-30", until: "2026-11-30" },
        { since: "2026-12-01", until: "2026-12-01" },
        { since: "2026-12-02", until: "2026-12-02" },
      ],
    });
  });

  test("counts the 29th of February in a leap year", () => {
    expect(splitDays("2028-02-28", "2028-03-01", "day")).toEqual({
      ok: true,
      value: [
        { since: "2028-02-28", until: "2028-02-28" },
        { since: "2028-02-29", until: "2028-02-29" },
        { since: "2028-03-01", until: "2028-03-01" },
      ],
    });
  });

  test("counts the 29th of February of the year 2000, a leap year", () => {
    expect(splitDays("2000-02-28", "2000-03-01", "day")).toEqual({
      ok: true,
      value: [
        { since: "2000-02-28", until: "2000-02-28" },
        { since: "2000-02-29", until: "2000-02-29" },
        { since: "2000-03-01", until: "2000-03-01" },
      ],
    });
  });

  test("skips the 29th of February of the year 2100, not a leap year", () => {
    expect(splitDays("2100-02-28", "2100-03-01", "day")).toEqual({
      ok: true,
      value: [
        { since: "2100-02-28", until: "2100-02-28" },
        { since: "2100-03-01", until: "2100-03-01" },
      ],
    });
  });

  test("skips the 29th of February in a common year", () => {
    expect(splitDays("2027-02-28", "2027-03-01", "day")).toEqual({
      ok: true,
      value: [
        { since: "2027-02-28", until: "2027-02-28" },
        { since: "2027-03-01", until: "2027-03-01" },
      ],
    });
  });
});

describe("splitDays by week", () => {
  test("cuts 7 days from the start, not calendar weeks", () => {
    expect(splitDays("2026-12-02", "2026-12-15", "week")).toEqual({
      ok: true,
      value: [
        { since: "2026-12-02", until: "2026-12-08" },
        { since: "2026-12-09", until: "2026-12-15" },
      ],
    });
  });

  test("shortens the last bucket to end at the end day", () => {
    expect(splitDays("2026-12-02", "2026-12-12", "week")).toEqual({
      ok: true,
      value: [
        { since: "2026-12-02", until: "2026-12-08" },
        { since: "2026-12-09", until: "2026-12-12" },
      ],
    });
  });

  test("cuts across a month boundary without a gap", () => {
    expect(splitDays("2026-11-28", "2026-12-10", "week")).toEqual({
      ok: true,
      value: [
        { since: "2026-11-28", until: "2026-12-04" },
        { since: "2026-12-05", until: "2026-12-10" },
      ],
    });
  });

  test("cuts across the end of a year without a gap", () => {
    expect(splitDays("2026-12-28", "2027-01-10", "week")).toEqual({
      ok: true,
      value: [
        { since: "2026-12-28", until: "2027-01-03" },
        { since: "2027-01-04", until: "2027-01-10" },
      ],
    });
  });

  test("cuts a single day into one bucket", () => {
    expect(splitDays("2026-12-06", "2026-12-06", "week")).toEqual({
      ok: true,
      value: [{ since: "2026-12-06", until: "2026-12-06" }],
    });
  });
});

describe("splitDays limits", () => {
  test("allows exactly the largest number of buckets", () => {
    const result = splitDays("2026-01-01", "2026-04-10", "day");

    expect(result.ok && result.value.length).toBe(MAX_SERIES_BUCKETS);
  });

  test("refuses one more bucket than the largest number", () => {
    expect(splitDays("2026-01-01", "2026-04-11", "day")).toEqual({
      ok: false,
      reason: "too_many_buckets",
    });
  });

  test("counts a short last week as a bucket", () => {
    expect(splitDays("2026-01-01", "2028-01-01", "week")).toEqual({
      ok: false,
      reason: "too_many_buckets",
    });
  });

  test("allows the largest number of weeks with a short last one", () => {
    const result = splitDays("2026-01-01", "2027-11-27", "week");

    expect(result.ok && result.value.length).toBe(MAX_SERIES_BUCKETS);
  });

  test("allows 700 days by week, which are 100 buckets", () => {
    const result = splitDays("2026-01-01", "2027-12-01", "week");

    expect(result.ok && result.value.length).toBe(MAX_SERIES_BUCKETS);
  });

  test("ends the last of 100 weeks on the 700th day", () => {
    const result = splitDays("2026-01-01", "2027-12-01", "week");

    expect(result.ok && result.value.at(-1)).toEqual({
      since: "2027-11-25",
      until: "2027-12-01",
    });
  });

  test("refuses 701 days by week, which are 101 buckets", () => {
    expect(splitDays("2026-01-01", "2027-12-02", "week")).toEqual({
      ok: false,
      reason: "too_many_buckets",
    });
  });

  test("refuses a start after the end", () => {
    expect(splitDays("2026-12-07", "2026-12-06", "day")).toEqual({
      ok: false,
      reason: "since_after_until",
    });
  });

  test("refuses a huge range without cutting it", () => {
    expect(splitDays("0001-01-01", "9999-12-31", "day")).toEqual({
      ok: false,
      reason: "too_many_buckets",
    });
  });
});

describe("jstDayOf", () => {
  test("gives the day in Japan time after 15:00 UTC", () => {
    expect(jstDayOf(Date.UTC(2026, 11, 5, 15, 0, 0))).toBe("2026-12-06");
  });

  test("gives the same day just before the day changes", () => {
    expect(jstDayOf(Date.UTC(2026, 11, 5, 14, 59, 59, 999))).toBe("2026-12-05");
  });

  test("crosses the end of a year", () => {
    expect(jstDayOf(Date.UTC(2026, 11, 31, 15, 0, 0))).toBe("2027-01-01");
  });
});
