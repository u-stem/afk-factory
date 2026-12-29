import { describe, expect, test } from "bun:test";

import {
  countCell,
  ratioCell,
} from "@/client/features/stats/lib/compare-table";

describe("countCell", () => {
  test("writes the number alone, without a bar", () => {
    expect(countCell("mergedCount", 0)).toEqual({
      id: "mergedCount",
      text: "0",
    });
  });
});

describe("ratioCell", () => {
  test("writes the percentage, the counts behind it and the bar", () => {
    expect(ratioCell("defects", { numerator: 18, denominator: 109 })).toEqual({
      id: "defects",
      text: "17%",
      counts: "18 / 109",
      bar: { percent: (18 / 109) * 100 },
    });
  });

  test("writes a small base as counts once, without a bar", () => {
    expect(ratioCell("defects", { numerator: 1, denominator: 4 })).toEqual({
      id: "defects",
      text: "1 / 4",
      counts: undefined,
      bar: undefined,
    });
  });

  test("writes a dash alone when nothing was counted", () => {
    expect(ratioCell("defects", { numerator: 0, denominator: 0 })).toEqual({
      id: "defects",
      text: "—",
      counts: undefined,
      bar: undefined,
    });
  });
});
