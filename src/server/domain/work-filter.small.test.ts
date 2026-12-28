import { describe, expect, test } from "bun:test";

import { filterDaysStart, filterPatterns } from "@/server/domain/work-filter";

// 日本時間の 2026年12月20日の朝8時。UTC では、まだ19日である。
const NOW = new Date("2026-12-19T23:00:00.000Z");

describe("filterDaysStart", () => {
  test("counts today in Japan as the last of the days", () => {
    expect(filterDaysStart(7, NOW)).toBe(
      Date.parse("2026-12-14T00:00:00.000+09:00"),
    );
  });

  test("starts at the beginning of today for one day", () => {
    expect(filterDaysStart(1, NOW)).toBe(
      Date.parse("2026-12-20T00:00:00.000+09:00"),
    );
  });
});

describe("filterPatterns", () => {
  test("finds every pattern that writes the document", () => {
    expect(filterPatterns(["design"])).toEqual([
      "design_first",
      "requirements_design_first",
    ]);
  });

  test("finds the patterns without a document, and the tasks without a pattern", () => {
    expect(filterPatterns(["none"])).toEqual([
      "implementation",
      "setup",
      "investigation",
      "review",
      null,
    ]);
  });

  test("joins what the values find", () => {
    expect(filterPatterns(["requirements", "design"])).toEqual([
      "requirements_first",
      "design_first",
      "requirements_design_first",
    ]);
  });
});
