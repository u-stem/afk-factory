import { describe, expect, test } from "bun:test";

import { jstDayOf as serverJstDayOf } from "@/server/domain/metrics-series";
import { parseJstDay } from "@/server/presentation/jst-date";
import { isCalendarDay, JST_OFFSET_MS, jstDayOf } from "@/shared/calendar-day";

// サーバーは `shared` を import できないので、JST の暦の計算を別に持っている。
// 2つが食い違わないことを、ここで確かめる(テストはどの層も import できる)。

describe("the JST offset", () => {
  test("is the one the server's day parser subtracts", () => {
    expect(parseJstDay("1970-01-01")).toBe(-JST_OFFSET_MS);
  });

  test.each([
    ["just before JST midnight", "2026-12-16T14:59:59.999Z"],
    ["at JST midnight", "2026-12-16T15:00:00.000Z"],
    ["across the new year", "2026-12-31T15:00:00.000Z"],
    ["before the epoch", "1969-12-31T14:59:59.999Z"],
  ])("gives the day the server's calendar gives (%s)", (_case, instant) => {
    expect(jstDayOf(Date.parse(instant))).toBe(
      serverJstDayOf(Date.parse(instant)),
    );
  });
});

describe("the calendar day check", () => {
  test.each([
    ["an ordinary day", "2026-12-17"],
    ["Feb 29 in a leap year", "2024-02-29"],
    ["Feb 29 in a century leap year", "2000-02-29"],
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
    ["year 0100", "0100-01-01"],
    ["slashes", "2026/12/17"],
    ["no zero padding", "2026-1-5"],
    ["a trailing time", "2026-12-17T00:00:00"],
    ["a leading space", " 2026-12-17"],
    ["a trailing newline", "2026-12-17\n"],
    ["a five digit year", "12026-12-17"],
    ["an empty string", ""],
  ])("agrees with the server's day parser (%s)", (_case, text) => {
    expect(isCalendarDay(text)).toBe(parseJstDay(text) !== undefined);
  });
});
