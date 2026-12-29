import { describe, expect, test } from "bun:test";

import {
  computeSpending,
  SPENDING_KEYS,
} from "@/server/domain/metrics-spending";

describe("SPENDING_KEYS", () => {
  test("starts with the work that writes code", () => {
    expect(SPENDING_KEYS).toEqual([
      "implementation",
      "review",
      "investigation",
      "audit",
    ]);
  });
});

describe("computeSpending", () => {
  test("adds up every record", () => {
    expect(
      computeSpending([
        { kind: "feature", source: "ui", costUsd: 1.5 },
        { kind: "review", source: "github_pull_request", costUsd: 2 },
      ]).totalUsd,
    ).toBe(3.5);
  });

  test.each([
    ["feature", "ui", "implementation"],
    ["bug", "cli", "implementation"],
    ["chore", "github_issue", "implementation"],
    ["setup", "ui", "implementation"],
    ["review", "github_pull_request", "review"],
    ["investigation", "cli", "investigation"],
    ["investigation", "audit", "audit"],
  ] as const)("puts %s from %s into %s", (kind, source, key) => {
    expect(computeSpending([{ kind, source, costUsd: 2 }]).byWork[key]).toBe(2);
  });

  test("adds the records of the same work", () => {
    expect(
      computeSpending([
        { kind: "feature", source: "ui", costUsd: 1 },
        { kind: "bug", source: "ui", costUsd: 2 },
      ]).byWork.implementation,
    ).toBe(3);
  });

  test("is zero for every work without a record", () => {
    expect(computeSpending([])).toEqual({
      totalUsd: 0,
      byWork: { implementation: 0, review: 0, investigation: 0, audit: 0 },
    });
  });
});
