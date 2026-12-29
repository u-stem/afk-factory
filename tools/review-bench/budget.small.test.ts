import { describe, expect, test } from "bun:test";

import { addLaunch, estimateText, fitsLimit, NO_COST } from "./budget";
import type { Problem } from "./problems";

const PROBLEM: Problem = {
  pr: 1,
  base: "a",
  head: "b",
  title: "",
  description: "",
  everyday: true,
  defects: [{ id: "1-a", file: "a.ts", what: "", foundWhen: "" }],
};

describe("addLaunch", () => {
  test("replaces the total with the one of a continued launch", () => {
    const first = addLaunch(NO_COST, 0.5, 2);

    expect(addLaunch(first, 0.6, 1.5)).toEqual({
      costUsd: 0.6,
      estimated: false,
    });
  });

  test("counts the whole cap of a launch that does not tell its cost", () => {
    const first = addLaunch(NO_COST, 0.5, 2);

    expect(addLaunch(first, null, 1.5)).toEqual({
      costUsd: 2,
      estimated: true,
    });
  });
});

// 1つの組の上限は、レビュー2回の $4 と、判定2回の $0.6 である。
describe("fitsLimit", () => {
  test("starts a pair that can end just at the limit", () => {
    expect(fitsLimit(1, PROBLEM, 9.6)).toBe(true);
  });

  test("does not start a pair that can go above the limit", () => {
    expect(fitsLimit(1.01, PROBLEM, 9.6)).toBe(false);
  });
});

describe("estimateText", () => {
  test("tells the launches, the expected cost and the limit", () => {
    expect(estimateText([PROBLEM], 2, 60)).toBe(
      [
        "Reviews: 4 (8 to 12 launches)",
        "Judgements: up to 4 launches",
        "Expected cost: about $5.12",
        "Limit: $60.00",
      ].join("\n"),
    );
  });

  // 1つの組は、見込みが $2.56 で、始めるには $8.6 の残りが要る。
  test.each([
    { limit: 4, leftOut: "4 of 4" },
    { limit: 11.1, leftOut: "2 of 4" },
  ])(
    "tells that $leftOut reviews will not run up to $limit dollars",
    ({ limit, leftOut }) => {
      expect(estimateText([PROBLEM], 2, limit)).toContain(
        `At the expected cost, ${leftOut} reviews will not run`,
      );
    },
  );

  test("does not tell so when the last pair can still start", () => {
    expect(estimateText([PROBLEM], 2, 11.2)).not.toContain("will not run");
  });
});
