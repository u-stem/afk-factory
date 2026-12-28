import { describe, expect, test } from "bun:test";

import {
  periodCondition,
  periodIn,
  readCost,
} from "@/client/features/work-items/lib/work-filter-form";

describe("readCost", () => {
  test.each([
    ["1", "", { min: 1 }],
    ["", "2.5", { max: 2.5 }],
    [" 1 ", "1", { min: 1, max: 1 }],
  ])("reads %p to %p", (min, max, expected) => {
    expect(readCost(min, max)).toEqual({
      ok: true,
      condition: { field: "cost", ...expected },
    });
  });

  test.each([
    ["", " ", "empty"],
    ["2", "1", "invalid"],
    ["one", "", "invalid"],
    ["-1", "", "invalid"],
  ] as const)("refuses %p to %p", (min, max, reason) => {
    expect(readCost(min, max)).toEqual({ ok: false, reason });
  });
});

const FIRST = new Date(2026, 11, 1);
const LAST = new Date(2026, 11, 28);

describe("periodCondition", () => {
  test("reads the days of a range", () => {
    expect(periodCondition("finished", { from: FIRST, to: LAST })).toEqual({
      field: "finished",
      since: "2026-12-01",
      until: "2026-12-28",
    });
  });

  test("reads one day as that day only", () => {
    expect(periodCondition("created", { from: FIRST })).toEqual({
      field: "created",
      since: "2026-12-01",
      until: "2026-12-01",
    });
  });

  test("reads nothing without a day", () => {
    expect(periodCondition("created", undefined)).toBeUndefined();
  });
});

describe("periodIn", () => {
  test.each([
    [
      { since: "2026-12-01", until: "2026-12-28" },
      { from: FIRST, to: LAST },
    ],
    [{ since: "2026-12-01" }, { from: FIRST, to: FIRST }],
    [{ until: "2026-12-28" }, { from: LAST, to: LAST }],
  ])("shows %o in the calendar", (days, expected) => {
    expect(periodIn([{ field: "created", ...days }], "created")).toEqual(
      expected,
    );
  });

  test.each([
    ["the last days", [{ field: "created", within: 7 }]],
    ["no condition", []],
  ] as const)("shows nothing for %s", (_name, filter) => {
    expect(periodIn(filter, "created")).toBeUndefined();
  });
});
