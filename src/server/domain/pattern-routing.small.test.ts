import { describe, expect, test } from "bun:test";

import { patternChoicesOf } from "@/server/domain/flow-pattern";
import {
  JUDGEMENT_SCRATCH_STALE_MARGIN,
  JUDGEMENT_SCRATCH_STALE_MS,
} from "@/server/domain/judgement-scratch";
import {
  judgedKindOf,
  needsPatternJudgement,
  PATTERN_ROUTING_LIMITS,
  type PatternFindings,
  patternJudgementPending,
  patternMarkAfterUpdate,
  ROUTED_PATTERNS,
  type RoutedPattern,
  routeOf,
} from "@/server/domain/pattern-routing";
import {
  type WorkItemKind,
  type WorkItemSource,
  type WorkItemStatus,
} from "@/server/domain/work-item";
import { READINESS_LIMITS } from "@/server/domain/work-item-readiness";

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

describe("ROUTED_PATTERNS", () => {
  test.each([...ROUTED_PATTERNS])(
    "is a pattern that an implementation item can choose (%s)",
    (pattern) => {
      expect(patternChoicesOf("feature")).toContain(pattern);
    },
  );
});

describe("needsPatternJudgement", () => {
  test("is true for a waiting Issue item that nobody judged", () => {
    expect(needsPatternJudgement(candidate())).toBe(true);
  });

  test.each<WorkItemSource>(["ui", "mcp", "cli"])(
    "is true for a waiting item from %s that nobody judged",
    (source) => {
      expect(needsPatternJudgement(candidate({ source }))).toBe(true);
    },
  );

  test("is false for a child that was split from a design", () => {
    expect(
      needsPatternJudgement(candidate({ source: "ui", splitChild: true })),
    ).toBe(false);
  });

  test.each<WorkItemSource>(["github_pull_request", "improvement", "audit"])(
    "is false for an item from %s",
    (source) => {
      expect(needsPatternJudgement(candidate({ source }))).toBe(false);
    },
  );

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

describe("patternJudgementPending", () => {
  function pending(
    overrides: Partial<Parameters<typeof patternJudgementPending>[0]> = {},
  ): Parameters<typeof patternJudgementPending>[0] {
    return { ...candidate(), canceledMidRun: false, ...overrides };
  }

  test("is true for a waiting Issue item that nobody judged", () => {
    expect(patternJudgementPending(pending())).toBe(true);
  });

  test.each<WorkItemStatus>(["on_hold", "failed", "canceled"])(
    "is true while the item is %s, because it is judged once it is waiting again",
    (status) => {
      expect(patternJudgementPending(pending({ status }))).toBe(true);
    },
  );

  test.each<WorkItemStatus>([
    "running",
    "paused",
    "awaiting_input",
    "in_review",
    "merge_checking",
    "done",
  ])("is false once the item has started (%s)", (status) => {
    expect(patternJudgementPending(pending({ status }))).toBe(false);
  });

  test("is false for an item canceled in the middle of a run", () => {
    expect(
      patternJudgementPending(
        pending({ status: "canceled", canceledMidRun: true }),
      ),
    ).toBe(false);
  });

  test("is false when the attempt was made for this text", () => {
    expect(
      patternJudgementPending(pending({ patternJudgedAt: UPDATED_AT })),
    ).toBe(false);
  });

  test("is false when a human chose", () => {
    expect(patternJudgementPending(pending({ patternChosenBy: "human" }))).toBe(
      false,
    );
  });

  test("is false for an item the factory does not route", () => {
    expect(patternJudgementPending(pending({ source: "audit" }))).toBe(false);
  });
});

// 要件と設計を書き始められる上限。
const ROOMY = { budgetUsd: 10, timeLimitMinutes: 60 };

const BOOLEANS = [false, true];

// 4つの所見の、すべての組み合わせ。
const FINDINGS: readonly PatternFindings[] = BOOLEANS.flatMap((openDecisions) =>
  BOOLEANS.flatMap((unclearDoneCondition) =>
    BOOLEANS.flatMap((largeChange) =>
      BOOLEANS.map((hardToUndo) => ({
        openDecisions,
        unclearDoneCondition,
        largeChange,
        hardToUndo,
      })),
    ),
  ),
);

describe("routeOf", () => {
  test.each(FINDINGS.filter((findings) => findings.largeChange))(
    "routes a large change to the requirements and the design (%j)",
    (findings) => {
      expect(routeOf(findings, ROOMY)).toBe("requirements_design_first");
    },
  );

  test.each<[boolean, boolean, boolean, RoutedPattern]>([
    [false, false, false, "implementation"],
    [true, false, false, "requirements_first"],
    [false, true, false, "requirements_first"],
    [true, true, false, "requirements_first"],
    [false, false, true, "design_first"],
    [true, false, true, "requirements_design_first"],
    [false, true, true, "requirements_design_first"],
    [true, true, true, "requirements_design_first"],
  ])(
    "routes a change that is not large (openDecisions %p, unclearDoneCondition %p, hardToUndo %p) to %s",
    (openDecisions, unclearDoneCondition, hardToUndo, pattern) => {
      expect(
        routeOf(
          {
            openDecisions,
            unclearDoneCondition,
            largeChange: false,
            hardToUndo,
          },
          ROOMY,
        ),
      ).toBe(pattern);
    },
  );

  // 設計の予備も払えない上限でも、人が見ないまま実装へ進ませない。
  test.each(FINDINGS.filter((findings) => findings.hardToUndo))(
    "never skips the design of a change that is hard to undo, even when the limits cannot pay for both documents (%j)",
    (findings) => {
      expect(routeOf(findings, { budgetUsd: 1, timeLimitMinutes: 60 })).toBe(
        "design_first",
      );
    },
  );

  // 予備は、要件と設計で1米ドルと10分である。それ以下では、要件を書き始められない。
  test.each<[number, number, RoutedPattern]>([
    [1, 60, "implementation"],
    [1.01, 60, "requirements_design_first"],
    [10, 10, "implementation"],
    [10, 11, "requirements_design_first"],
  ])(
    "takes a large change as not large when the limits of %p USD and %p minutes cannot pay the reserves",
    (budgetUsd, timeLimitMinutes, pattern) => {
      expect(
        routeOf(
          {
            openDecisions: false,
            unclearDoneCondition: false,
            largeChange: true,
            hardToUndo: false,
          },
          { budgetUsd, timeLimitMinutes },
        ),
      ).toBe(pattern);
    },
  );

  test("still asks for the requirements of an unaffordable large change that leaves decisions open", () => {
    expect(
      routeOf(
        {
          openDecisions: true,
          unclearDoneCondition: false,
          largeChange: true,
          hardToUndo: false,
        },
        { budgetUsd: 1, timeLimitMinutes: 60 },
      ),
    ).toBe("requirements_first");
  });
});

describe("judgedKindOf", () => {
  const untouched = {
    source: "github_issue",
    kind: "feature",
    createdAt: UPDATED_AT,
    updatedAt: UPDATED_AT,
  } as const;

  test("makes a reported defect a bug when nobody touched the item", () => {
    expect(judgedKindOf(untouched, true)).toBe("bug");
  });

  test("keeps the kind of an item that is not a report of a defect", () => {
    expect(judgedKindOf(untouched, false)).toBe("feature");
  });

  test("keeps the kind of an item that was updated after it was added", () => {
    const updatedAt = new Date(UPDATED_AT.getTime() + 1);

    expect(judgedKindOf({ ...untouched, updatedAt }, true)).toBe("feature");
  });

  test.each<WorkItemSource>(["ui", "mcp", "cli"])(
    "keeps the kind of an item from %s, because the person may have chosen it",
    (source) => {
      expect(judgedKindOf({ ...untouched, source }, true)).toBe("feature");
    },
  );

  test("keeps a kind other than the default", () => {
    expect(judgedKindOf({ ...untouched, kind: "chore" }, true)).toBe("chore");
  });
});

describe("PATTERN_ROUTING_LIMITS", () => {
  test("allows the same time and money as one readiness check", () => {
    expect([
      PATTERN_ROUTING_LIMITS.timeoutMs,
      PATTERN_ROUTING_LIMITS.budgetUsd,
    ]).toEqual([READINESS_LIMITS.timeoutMs, READINESS_LIMITS.budgetUsd]);
  });

  test("keeps the time limit within the margin of the stale bound of the scratch folders", () => {
    expect(
      PATTERN_ROUTING_LIMITS.timeoutMs * JUDGEMENT_SCRATCH_STALE_MARGIN,
    ).toBeLessThanOrEqual(JUDGEMENT_SCRATCH_STALE_MS);
  });

  test("keeps the stale bound far above the time that a running judgement can take", () => {
    // 時間の上限と、ログインの読み出し(10秒)を足した値の、5倍以上である。
    expect(JUDGEMENT_SCRATCH_STALE_MS).toBeGreaterThanOrEqual(
      (PATTERN_ROUTING_LIMITS.timeoutMs + 10_000) * 5,
    );
  });
});

describe("patternMarkAfterUpdate", () => {
  const BEFORE = new Date("2026-12-01T00:00:00.000Z");
  const AFTER = new Date("2026-12-02T00:00:00.000Z");

  // 更新の前のタスクと、更新の後の値。印は、更新の前の更新日時に合っている。
  function input(
    overrides: Partial<Parameters<typeof patternMarkAfterUpdate>[0]> = {},
  ): Parameters<typeof patternMarkAfterUpdate>[0] {
    return {
      current: {
        title: "Title",
        description: "Body",
        updatedAt: BEFORE,
        patternJudgedAt: BEFORE,
      },
      next: {
        source: "github_issue",
        kind: "feature",
        status: "todo",
        title: "Title",
        description: "Body",
        pattern: null,
        patternChosenBy: null,
        patternJudgedAt: BEFORE,
      },
      entry: "human",
      updatedAt: AFTER,
      ...overrides,
    };
  }

  function withNext(
    next: Partial<Parameters<typeof patternMarkAfterUpdate>[0]["next"]>,
    overrides: Partial<Parameters<typeof patternMarkAfterUpdate>[0]> = {},
  ) {
    const base = input();
    return input({ next: { ...base.next, ...next }, ...overrides });
  }

  test("carries the mark to the new update time when the text is the same", () => {
    expect(patternMarkAfterUpdate(input())).toEqual(AFTER);
  });

  test("does not carry the mark when the title changed", () => {
    expect(patternMarkAfterUpdate(withNext({ title: "Other" }))).toEqual(
      BEFORE,
    );
  });

  test("does not carry the mark when the description changed", () => {
    expect(patternMarkAfterUpdate(withNext({ description: "Other" }))).toEqual(
      BEFORE,
    );
  });

  test("does not carry a mark that was written for another text", () => {
    const stale = new Date("2026-11-01T00:00:00.000Z");
    const base = input();

    expect(
      patternMarkAfterUpdate(
        input({
          current: { ...base.current, patternJudgedAt: stale },
          next: { ...base.next, patternJudgedAt: stale },
        }),
      ),
    ).toEqual(stale);
  });

  test("leaves an item without a mark without one", () => {
    const base = input();

    expect(
      patternMarkAfterUpdate(
        input({
          current: { ...base.current, patternJudgedAt: null },
          next: { ...base.next, patternJudgedAt: null },
        }),
      ),
    ).toBeNull();
  });

  test("does not keep a mark that the update cleared", () => {
    expect(
      patternMarkAfterUpdate(withNext({ patternJudgedAt: null })),
    ).toBeNull();
  });

  test("marks the text that the MCP entry wrote, so that it is not judged", () => {
    const base = input();

    expect(
      patternMarkAfterUpdate(
        input({
          entry: "mcp",
          current: { ...base.current, patternJudgedAt: null },
          next: { ...base.next, title: "Other", patternJudgedAt: null },
        }),
      ),
    ).toEqual(AFTER);
  });

  test("marks the text that the MCP entry wrote over a mark of the older text", () => {
    expect(
      patternMarkAfterUpdate(
        withNext({ description: "Other" }, { entry: "mcp" }),
      ),
    ).toEqual(AFTER);
  });

  test("does not mark an MCP update of an item that does not await the judgement", () => {
    expect(
      patternMarkAfterUpdate(
        withNext(
          { title: "Other", patternJudgedAt: null, source: "improvement" },
          { entry: "mcp" },
        ),
      ),
    ).toBeNull();
  });

  test("does not mark an MCP update of an item that the factory chose for", () => {
    expect(
      patternMarkAfterUpdate(
        withNext(
          { title: "Other", patternJudgedAt: null, patternChosenBy: "factory" },
          { entry: "mcp" },
        ),
      ),
    ).toBeNull();
  });

  test.each<WorkItemStatus>(["todo", "on_hold", "failed", "canceled"])(
    "moves the mark of an MCP item that was judged while it is %s, so that it is not judged again",
    (status) => {
      expect(
        patternMarkAfterUpdate(
          withNext({ title: "Other", source: "mcp", status }, { entry: "mcp" }),
        ),
      ).toEqual(AFTER);
    },
  );

  test("leaves the first judgement of an MCP item that was not judged yet", () => {
    const base = input();

    expect(
      patternMarkAfterUpdate(
        input({
          entry: "mcp",
          current: { ...base.current, patternJudgedAt: null },
          next: {
            ...base.next,
            source: "mcp",
            title: "Other",
            patternJudgedAt: null,
          },
        }),
      ),
    ).toBeNull();
  });

  describe.each<WorkItemStatus>(["todo", "on_hold", "failed", "canceled"])(
    "an MCP update of an Issue item that is %s",
    (status) => {
      test("moves the mark, so that the item is not judged again", () => {
        expect(
          patternMarkAfterUpdate(
            withNext({ title: "Other", status }, { entry: "mcp" }),
          ),
        ).toEqual(AFTER);
      });

      // 着手待ちのタスクだけは、判断を待っていても、新しい印を書く。
      const marksUnjudged = status === "todo";

      test(`${marksUnjudged ? "marks" : "does not mark"} an item that was not judged yet`, () => {
        const base = input();

        expect(
          patternMarkAfterUpdate(
            input({
              entry: "mcp",
              current: { ...base.current, patternJudgedAt: null },
              next: {
                ...base.next,
                title: "Other",
                status,
                patternJudgedAt: null,
              },
            }),
          ),
        ).toEqual(marksUnjudged ? AFTER : null);
      });

      test(`${marksUnjudged ? "replaces" : "keeps"} the mark of the text before a human edit`, () => {
        const stale = new Date("2026-11-01T00:00:00.000Z");
        const base = input();

        expect(
          patternMarkAfterUpdate(
            input({
              entry: "mcp",
              current: { ...base.current, patternJudgedAt: stale },
              next: { ...base.next, status, patternJudgedAt: stale },
            }),
          ),
        ).toEqual(marksUnjudged ? AFTER : stale);
      });
    },
  );

  test("does not move the mark when a human edits the text of an Issue item on hold", () => {
    expect(
      patternMarkAfterUpdate(withNext({ title: "Other", status: "on_hold" })),
    ).toEqual(BEFORE);
  });

  test("does not mark a human update of the text", () => {
    expect(
      patternMarkAfterUpdate(
        withNext({ title: "Other", patternJudgedAt: null }),
      ),
    ).toBeNull();
  });
});
