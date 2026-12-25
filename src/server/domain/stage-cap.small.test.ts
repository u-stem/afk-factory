import { describe, expect, test } from "bun:test";

import {
  capFrom,
  grantedCap,
  grantOf,
  lesserLimit,
  limitStopReason,
  ownerOf,
  shortageOf,
} from "@/server/domain/stage-cap";

const LIMIT = { capUsd: 6, capMs: 600 };
const NONE = { costUsd: 0, activeMs: 0 };
const PLENTY = { budgetUsd: 100, timeMs: 10_000 };
const RESERVE = { reserveUsd: 0.5, reserveMs: 50 };

describe("limitStopReason", () => {
  test.each([
    ["budget", "stage", "budget_cap"],
    ["time", "stage", "time_cap"],
    ["budget", "run", "run_budget"],
    ["time", "run", "run_time"],
  ] as const)("names %s of the %s as %s", (limit, owner, reason) => {
    expect(limitStopReason(limit, owner)).toBe(reason);
  });
});

describe("lesserLimit", () => {
  test("takes the smaller amount and the smaller time", () => {
    expect(
      lesserLimit({ capUsd: 1, capMs: 900 }, { capUsd: 2, capMs: 300 }),
    ).toEqual({ capUsd: 1, capMs: 300 });
  });
});

describe("shortageOf", () => {
  test.each([
    ["exactly enough", { budgetUsd: 12.5, timeMs: 1250 }, undefined],
    ["short of money", { budgetUsd: 12.4, timeMs: 1250 }, "budget_short"],
    ["short of time", { budgetUsd: 12.5, timeMs: 1249 }, "time_short"],
    ["short of both", { budgetUsd: 0, timeMs: 0 }, "budget_short"],
  ] as const)("adds every need and the reserve (%s)", (_name, left, reason) => {
    expect(shortageOf(left, [LIMIT, LIMIT], RESERVE)).toBe(reason);
  });
});

describe("grantedCap", () => {
  test("gives the limit when the run has plenty left", () => {
    expect(
      grantedCap(LIMIT, { spent: NONE, left: PLENTY, reserve: RESERVE }),
    ).toEqual({ budgetUsd: 6, timeMs: 600 });
  });

  test("keeps the reserve when the limit was raised over what is left", () => {
    expect(
      grantedCap(
        { capUsd: 100, capMs: 600 },
        {
          spent: NONE,
          left: { budgetUsd: 5, timeMs: 10_000 },
          reserve: RESERVE,
        },
      ),
    ).toEqual({ budgetUsd: 4.5, timeMs: 600, runBound: ["budget"] });
  });

  test("does not take off twice what the stage already used", () => {
    expect(
      grantedCap(LIMIT, {
        spent: { costUsd: 3, activeMs: 300 },
        left: { budgetUsd: 5, timeMs: 10_000 },
        reserve: RESERVE,
      }),
    ).toEqual({ budgetUsd: 6, timeMs: 600 });
  });

  test("gives no more than what was used when nothing is left", () => {
    expect(
      grantedCap(LIMIT, {
        spent: { costUsd: 3, activeMs: 300 },
        left: { budgetUsd: 0.5, timeMs: 50 },
        reserve: RESERVE,
      }),
    ).toEqual({ budgetUsd: 3, timeMs: 300, runBound: ["budget", "time"] });
  });

  test("gives the assured amount even when the run has less left", () => {
    expect(
      grantedCap(LIMIT, {
        spent: NONE,
        left: { budgetUsd: 0, timeMs: 0 },
        reserve: RESERVE,
        assured: { capUsd: 2, capMs: 900 },
      }),
    ).toEqual({ budgetUsd: 2, timeMs: 600, runBound: ["budget"] });
  });
});

describe("ownerOf", () => {
  test.each([
    ["budget", "run"],
    ["time", "stage"],
  ] as const)("tells that %s was set by the %s", (limit, owner) => {
    const cap = grantOf(1, 2, { budget: "run", time: "stage" });

    expect(ownerOf(cap, limit)).toBe(owner);
  });

  test("takes a cap without a mark as the limit of the stage", () => {
    expect(ownerOf({}, "budget")).toBe("stage");
  });
});

describe("capFrom", () => {
  test("moves the cap by what the role used before the stage", () => {
    expect(
      capFrom(
        { budgetUsd: 2, timeMs: 100, runBound: ["time"] },
        { costUsd: 1, activeMs: 50 },
      ),
    ).toEqual({ budgetUsd: 3, timeMs: 150, runBound: ["time"] });
  });
});
