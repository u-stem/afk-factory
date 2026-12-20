import { describe, expect, test } from "bun:test";

import {
  headerTextOf,
  rowTimeOf,
  timeColumnOf,
} from "@/client/features/away/lib/away-time";

// 表示する場所の時間帯に依らないよう、時刻は現地の時刻で作る。
const NOW = new Date(2026, 11, 20, 18, 30);

function at(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
) {
  return new Date(year, month - 1, day, hour, minute);
}

describe("timeColumnOf", () => {
  test("is the time only when the away began today", () => {
    expect(timeColumnOf(at(2026, 12, 20, 9, 5), NOW)).toBe("time");
  });

  test("is the date and the time when the away began on another day of this year", () => {
    expect(timeColumnOf(at(2026, 12, 19, 22, 5), NOW)).toBe("date");
  });

  test("is the year, the date and the time when the away began in another year", () => {
    expect(timeColumnOf(at(2025, 12, 31, 22, 5), NOW)).toBe("year");
  });
});

describe("rowTimeOf", () => {
  test("writes only the time for today", () => {
    expect(rowTimeOf(at(2026, 12, 20, 9, 5).toISOString(), NOW)).toEqual({
      text: "9:05",
      iso: at(2026, 12, 20, 9, 5).toISOString(),
    });
  });

  test("writes the date for another day", () => {
    expect(rowTimeOf(at(2026, 12, 19, 22, 5).toISOString(), NOW)?.text).toBe(
      "12月19日 22:05",
    );
  });

  test("writes the year for another year", () => {
    expect(rowTimeOf(at(2025, 12, 31, 22, 5).toISOString(), NOW)?.text).toBe(
      "2025年12月31日 22:05",
    );
  });

  test("returns null when the time is unknown", () => {
    expect(rowTimeOf(null, NOW)).toBeNull();
  });
});

describe("headerTextOf", () => {
  const startedAt = at(2026, 12, 20, 9, 5);
  const endedAt = at(2026, 12, 20, 11, 46);

  test("tells the period and how long it was", () => {
    expect(headerTextOf({ startedAt, endedAt, work: null }, NOW)).toBe(
      ["9:05 から 11:46 まで", "2時間41分"].join(" "),
    );
  });

  test("adds the work time and the cost of the factory", () => {
    expect(
      headerTextOf(
        { startedAt, endedAt, work: { workMs: 115 * 60_000, costUsd: 12.4 } },
        NOW,
      ),
    ).toBe(
      [
        ["9:05 から 11:46 まで", "2時間41分"].join(" "),
        ["ファクトリーの作業", "1時間55分"].join(" "),
        "$12.40",
      ].join(" · "),
    );
  });

  test("writes the date of an away that began on another day", () => {
    expect(
      headerTextOf(
        { startedAt: at(2026, 12, 19, 22, 5), endedAt, work: null },
        NOW,
      ),
    ).toBe(["12月19日 22:05 から 11:46 まで", "13時間41分"].join(" "));
  });
});
