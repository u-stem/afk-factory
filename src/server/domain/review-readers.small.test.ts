import { describe, expect, test } from "bun:test";

import type { ReviewReport } from "@/server/domain/pull-request-review";
import {
  REVIEW_ASPECTS,
  type ReviewAspect,
} from "@/server/domain/review-aspect";
import {
  covers,
  least,
  minus,
  planReaders,
  REVIEW_READER_LIMITS,
  type ReviewReader,
  type Spend,
  unreadAspects,
} from "@/server/domain/review-readers";

const ALWAYS = ["acceptance", "impact"] as const;
const { total, coordinator, usual } = REVIEW_READER_LIMITS;

// いつもの読み手とまとめ役のほかに、足した読み手を `extras` 人起こせる残り。
const leftFor = (extras: number) => ({
  costUsd: coordinator.costUsd + usual.costUsd * (1 + extras),
  activeMs: coordinator.activeMs + usual.activeMs * (1 + extras),
});

const plan = (extras: readonly ReviewAspect[], left: Spend = total) =>
  planReaders([...ALWAYS, ...extras], left).map((group) => group.join("+"));

describe("planReaders", () => {
  test("has one reader for the usual aspects", () => {
    expect(plan([])).toEqual(["acceptance+impact"]);
  });

  test("gives each added aspect a reader of its own, the design first", () => {
    expect(plan(["design", "ui", "security"])).toEqual([
      "acceptance+impact",
      "design",
      "security",
      "ui",
    ]);
  });

  test("pairs the close aspects when there are too many for one reader each", () => {
    expect(plan(["design", "ui", "migration", "operation"])).toEqual([
      "acceptance+impact",
      "design",
      "ui",
      "migration+operation",
    ]);
  });

  test("does not pair aspects when only one of the pair applies", () => {
    expect(plan(["design", "ui", "security", "interface"])).toEqual([
      "acceptance+impact",
      "design",
      "security+interface",
      "ui",
    ]);
  });

  test("moves what is still too many to the reader of the usual aspects", () => {
    expect(planReaders(REVIEW_ASPECTS, total)).toEqual([
      [...ALWAYS, "migration", "operation"],
      ["design"],
      ["security", "interface"],
      ["ui"],
    ]);
  });

  test("keeps the design to the last when little is left", () => {
    expect(plan(["design", "ui", "security"], leftFor(1))).toEqual([
      "acceptance+impact+ui+security",
      "design",
    ]);
  });

  // 先に起こした読み手が残りを使い切ると、後の観点は読まれない。画面の見落としより、安全の見落としのほうが、害が重い。
  test("keeps the security over the screens when little is left", () => {
    expect(plan(["design", "ui", "security"], leftFor(2))).toEqual([
      "acceptance+impact+ui",
      "design",
      "security",
    ]);
  });

  test.each([
    ["money", { ...total, costUsd: 1 }],
    ["time", { ...total, activeMs: 1 }],
  ])("has one reader for everything without enough %s", (_name, left) => {
    expect(plan(["design", "ui"], left)).toEqual([
      "acceptance+impact+design+ui",
    ]);
  });

  test("gives every aspect to exactly one reader, for every set and every left", () => {
    const extras = REVIEW_ASPECTS.slice(ALWAYS.length);
    const wrong = Array.from({ length: 2 ** extras.length }, (_, bits) =>
      extras.filter((_aspect, index) => ((bits >> index) & 1) === 1),
    ).flatMap((chosen) =>
      [0, 1, 2, 3, 4].filter((count) => {
        const groups = planReaders([...ALWAYS, ...chosen], leftFor(count));
        return (
          groups.length > REVIEW_READER_LIMITS.readers ||
          groups.length > count + 1 ||
          groups.flat().toSorted().join() !==
            [...ALWAYS, ...chosen].toSorted().join()
        );
      }),
    );

    expect(wrong).toEqual([]);
  });
});

describe("the sums of money and time", () => {
  const A = { costUsd: 3, activeMs: 10 };
  const B = { costUsd: 1, activeMs: 20 };

  test("subtracts both", () => {
    expect(minus(A, B)).toEqual({ costUsd: 2, activeMs: -10 });
  });

  test("takes the smaller one of each", () => {
    expect(least(A, B)).toEqual({ costUsd: 1, activeMs: 10 });
  });

  test("covers only when both are enough", () => {
    expect([covers(A, A), covers(A, B), covers(B, A)]).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe("unreadAspects", () => {
  const REPORT: ReviewReport = {
    outcome: "reviewed",
    stopReason: null,
    summary: "Fine.",
    findings: [],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: "a".repeat(40),
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };
  const SPENT = { costUsd: 1, activeMs: 1 };

  test("has the aspects of the readers that did not finish, in order", () => {
    const readers: readonly ReviewReader[] = [
      {
        index: 0,
        aspects: ALWAYS,
        ...SPENT,
        outcome: "finished",
        reason: null,
        report: REPORT,
      },
      {
        index: 1,
        aspects: ["security"],
        ...SPENT,
        outcome: "failed",
        reason: "budget_cap",
        report: null,
      },
      {
        index: 2,
        aspects: ["design"],
        ...SPENT,
        outcome: "not_started",
        reason: null,
        report: null,
      },
    ];

    expect(unreadAspects(readers)).toEqual(["design", "security"]);
  });
});
