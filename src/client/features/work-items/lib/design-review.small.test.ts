import { describe, expect, test } from "bun:test";

import type { Run } from "@/client/features/work-items/api/work-items-api";
import {
  approvalEffectOf,
  approvedTextOf,
  designConflictMessage,
  designGateOf,
} from "@/client/features/work-items/lib/design-review";
import {
  DESIGN_APPROVAL_STALE_MESSAGE,
  DESIGN_APPROVAL_WORKTREE_MISSING_MESSAGE,
} from "@/client/features/work-items/lib/design-review-text";

const DESIGN: NonNullable<Run["design"]> = {
  summary: "Add a search box",
  approach: "Filter the posts by title.",
  files: ["src/list.ts"],
  openQuestions: [],
  digest: "d".repeat(64),
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: "2026-12-04T09:10:00.000Z",
  approvedAt: null,
  redoable: false,
};

type Waiting = Pick<
  Run,
  "id" | "result" | "pauseReason" | "resumeRequested" | "design"
>;

// 設計の確認を待っている実行。判断に使う項目だけを持つ。
function waiting(overrides: Partial<Waiting> = {}): Waiting {
  return {
    id: "run-1",
    result: "paused",
    pauseReason: "design_review",
    resumeRequested: false,
    design: DESIGN,
    ...overrides,
  };
}

describe("designGateOf", () => {
  test("finds the latest run that waits at the gate with its design", () => {
    const run = waiting();

    expect(designGateOf([run])).toEqual({ run, design: DESIGN });
  });

  test("finds nothing without a run", () => {
    expect(designGateOf([])).toBeUndefined();
  });

  test.each([
    ["a run that is not paused", { result: "running" }],
    ["a pause for another reason", { pauseReason: "user" }],
    ["a resume that was already asked for", { resumeRequested: true }],
    ["a run without a design", { design: null }],
  ] as const)("finds nothing for %s", (_case, overrides) => {
    expect(designGateOf([waiting(overrides)])).toBeUndefined();
  });

  test("looks only at the latest run", () => {
    const older = waiting({ id: "run-0" });
    const latest = waiting({ id: "run-1", result: "failed" });

    expect(designGateOf([latest, older])).toBeUndefined();
  });
});

describe("approvedTextOf", () => {
  const NOW = Date.parse("2026-12-15T03:00:00.000Z");

  test("says when a person approved the design", () => {
    expect(
      approvedTextOf({ approvedAt: "2026-12-14T15:20:00.000Z" }, NOW),
    ).toContain("に承認");
  });

  test("says nothing for a design that nobody approved", () => {
    expect(approvedTextOf({ approvedAt: null }, NOW)).toBeUndefined();
  });
});

describe("designConflictMessage", () => {
  const shown = DESIGN.digest;

  test("says that the folder is missing when the same design still waits", () => {
    expect(designConflictMessage(shown, [waiting()])).toBe(
      DESIGN_APPROVAL_WORKTREE_MISSING_MESSAGE,
    );
  });

  test("tells to check again when another design waits now", () => {
    const next = waiting({ design: { ...DESIGN, digest: "e".repeat(64) } });

    expect(designConflictMessage(shown, [next])).toBe(
      DESIGN_APPROVAL_STALE_MESSAGE,
    );
  });

  test("says nothing when the run already moved on", () => {
    expect(
      designConflictMessage(shown, [waiting({ resumeRequested: true })]),
    ).toBeUndefined();
  });

  test("says nothing when the item is gone", () => {
    expect(designConflictMessage(shown, undefined)).toBeUndefined();
  });
});

describe("approvalEffectOf", () => {
  test("tells what the approval means when open questions remain", () => {
    expect(approvalEffectOf({ openQuestions: ["Which limit?"] })).toBe(
      "承認すると設計が勧める選択肢で進めます。",
    );
  });

  test("says nothing without open questions", () => {
    expect(approvalEffectOf({ openQuestions: [] })).toBeUndefined();
  });
});
