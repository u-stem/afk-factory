import { describe, expect, test } from "bun:test";

import { patternChoicesOf } from "@/server/domain/flow-pattern";
import {
  isPatternChooser,
  needsPatternJudgement,
  PATTERN_CHOOSERS,
  ROUTED_PATTERNS,
  ROUTED_SOURCES,
  routeOf,
} from "@/server/domain/pattern-routing";
import {
  WORK_ITEM_SOURCES,
  type WorkItemKind,
  type WorkItemSource,
  type WorkItemStatus,
} from "@/server/domain/work-item";

const UPDATED_AT = new Date("2026-12-01T00:00:00.000Z");

function candidate(
  overrides: Partial<Parameters<typeof needsPatternJudgement>[0]> = {},
): Parameters<typeof needsPatternJudgement>[0] {
  return {
    source: "github_issue",
    kind: "feature",
    status: "todo",
    pattern: null,
    patternChosenBy: null,
    patternJudgedAt: null,
    updatedAt: UPDATED_AT,
    ...overrides,
  };
}

describe("PATTERN_CHOOSERS", () => {
  test("lists the human before the factory", () => {
    expect(PATTERN_CHOOSERS).toEqual(["human", "factory"]);
  });

  test("accepts a chooser", () => {
    expect(isPatternChooser("factory")).toBe(true);
  });

  test("rejects a value that is not a chooser", () => {
    expect(isPatternChooser("agent")).toBe(false);
  });
});

describe("ROUTED_PATTERNS", () => {
  test.each([...ROUTED_PATTERNS])(
    "is a pattern that an implementation item can choose (%s)",
    (pattern) => {
      expect(patternChoicesOf("feature")).toContain(pattern);
    },
  );
});

describe("ROUTED_SOURCES", () => {
  test.each([...ROUTED_SOURCES])(
    "is a source that a work item can have (%s)",
    (source) => {
      expect(WORK_ITEM_SOURCES).toContain(source);
    },
  );
});

describe("routeOf", () => {
  test("routes to implementation when nothing is unsettled", () => {
    expect(routeOf({ openDecisions: false, unclearDoneCondition: false })).toBe(
      "implementation",
    );
  });

  test("routes to requirements when a decision is open", () => {
    expect(routeOf({ openDecisions: true, unclearDoneCondition: false })).toBe(
      "requirements_first",
    );
  });

  test("routes to requirements when the done condition is unclear", () => {
    expect(routeOf({ openDecisions: false, unclearDoneCondition: true })).toBe(
      "requirements_first",
    );
  });

  test("routes to requirements when both are unsettled", () => {
    expect(routeOf({ openDecisions: true, unclearDoneCondition: true })).toBe(
      "requirements_first",
    );
  });
});

describe("needsPatternJudgement", () => {
  test("is true for a waiting Issue item that nobody judged", () => {
    expect(needsPatternJudgement(candidate())).toBe(true);
  });

  test.each<WorkItemSource>([
    "ui",
    "mcp",
    "cli",
    "github_pull_request",
    "improvement",
    "audit",
  ])("is false for an item from %s", (source) => {
    expect(needsPatternJudgement(candidate({ source }))).toBe(false);
  });

  test.each<WorkItemKind>(["setup", "investigation", "review"])(
    "is false for the %s kind, which is not the implementation flow",
    (kind) => {
      expect(needsPatternJudgement(candidate({ kind }))).toBe(false);
    },
  );

  test.each<WorkItemStatus>([
    "on_hold",
    "running",
    "paused",
    "awaiting_input",
    "in_review",
    "reported",
    "merge_checking",
    "done",
    "canceled",
    "failed",
  ])("is false while the item is %s", (status) => {
    expect(needsPatternJudgement(candidate({ status }))).toBe(false);
  });

  test("is false when the item has a pattern", () => {
    expect(needsPatternJudgement(candidate({ pattern: "design_first" }))).toBe(
      false,
    );
  });

  test("is false when a human chose, even the default", () => {
    expect(needsPatternJudgement(candidate({ patternChosenBy: "human" }))).toBe(
      false,
    );
  });

  test("is false when the factory chose the default", () => {
    expect(
      needsPatternJudgement(candidate({ patternChosenBy: "factory" })),
    ).toBe(false);
  });

  test("is false when the attempt was made for this text", () => {
    expect(
      needsPatternJudgement(candidate({ patternJudgedAt: UPDATED_AT })),
    ).toBe(false);
  });

  test("is true again when the text changed after the attempt", () => {
    expect(
      needsPatternJudgement(
        candidate({ patternJudgedAt: new Date("2026-11-30T00:00:00.000Z") }),
      ),
    ).toBe(true);
  });

  test("reads an item that has no provenance fields as not yet judged", () => {
    const { patternChosenBy: _chosenBy, ...rest } = candidate();
    const { patternJudgedAt: _judgedAt, ...without } = rest;

    expect(needsPatternJudgement(without)).toBe(true);
  });
});
