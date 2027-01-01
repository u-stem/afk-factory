import { describe, expect, test } from "bun:test";

import type { Run } from "@/shared/api-types";
import { GATE_DOCUMENT_TEXTS } from "@/shared/gate-document-text";
import {
  APPROVAL_WORKTREE_MISSING_MESSAGE,
  gateConflictMessage,
  gateOf,
  unapprovedRequirementsOf,
} from "@/shared/gate-review";

const DESIGN: NonNullable<Run["design"]> = {
  summary: "Add a search box",
  approach: "Filter the posts by title.",
  files: ["src/list.ts"],
  openQuestions: [],
  overview: null,
  answers: [],
  mockup: null,
  mockupVersion: 0,
  mockupRedoable: false,
  details: null,
  decision: null,
  digest: "d".repeat(64),
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: "2026-12-04T09:10:00.000Z",
  approvedAt: null,
  approvedEntry: null,
  redoable: false,
  split: null,
  refutation: null,
};

const REQUIREMENTS: NonNullable<Run["requirements"]> = {
  summary: "Readers can search the posts by title",
  acceptanceCriteria: ["Typing narrows the list to matching titles"],
  constraints: [],
  outOfScope: [],
  openQuestions: [],
  digest: "f".repeat(64),
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: "2026-12-04T09:10:00.000Z",
  approvedAt: null,
  approvedEntry: null,
  redoable: false,
};

type Waiting = Pick<
  Run,
  | "id"
  | "attempt"
  | "designRedo"
  | "continuesInputRequest"
  | "result"
  | "pauseReason"
  | "resumeRequested"
  | "requirements"
  | "design"
>;

// 設計の確認を待っている実行。判断に使うタスクだけを持つ。
function waiting(overrides: Partial<Waiting> = {}): Waiting {
  return {
    id: "run-1",
    attempt: 1,
    designRedo: null,
    continuesInputRequest: null,
    result: "paused",
    pauseReason: "design_review",
    resumeRequested: false,
    requirements: null,
    design: DESIGN,
    ...overrides,
  };
}

// 要件の確認を待っている実行。
function waitingForRequirements(overrides: Partial<Waiting> = {}): Waiting {
  return waiting({
    pauseReason: "requirements_review",
    requirements: REQUIREMENTS,
    design: null,
    ...overrides,
  });
}

describe("gateOf", () => {
  test("finds the latest run that waits at the gate of the design with its design", () => {
    const run = waiting();

    expect(gateOf([run])).toEqual({
      run,
      document: "design",
      content: DESIGN,
    });
  });

  test("finds the latest run that waits at the gate of the requirements with its requirements", () => {
    const run = waitingForRequirements();

    expect(gateOf([run])).toEqual({
      run,
      document: "requirements",
      content: REQUIREMENTS,
    });
  });

  test("finds nothing without a run", () => {
    expect(gateOf([])).toBeUndefined();
  });

  test.each([
    ["a run that is not paused", { result: "running" }],
    ["a pause for another reason", { pauseReason: "user" }],
    ["a resume that was already asked for", { resumeRequested: true }],
    ["a run without a design", { design: null }],
  ] as const)("finds nothing for %s", (_case, overrides) => {
    expect(gateOf([waiting(overrides)])).toBeUndefined();
  });

  test("finds nothing for a run at the gate of the requirements without requirements", () => {
    expect(
      gateOf([waitingForRequirements({ requirements: null })]),
    ).toBeUndefined();
  });

  test("looks only at the latest run", () => {
    const older = waiting({ id: "run-0" });
    const latest = waiting({ id: "run-1", result: "failed" });

    expect(gateOf([latest, older])).toBeUndefined();
  });
});

describe("unapprovedRequirementsOf", () => {
  test("gives the requirements of the run that waits at the design", () => {
    const runs = [waiting({ requirements: REQUIREMENTS })];

    expect(unapprovedRequirementsOf(runs, gateOf(runs))).toEqual({
      runId: "run-1",
      content: REQUIREMENTS,
    });
  });

  test("gives the requirements of an earlier run to a redo of the design", () => {
    const runs = [
      waiting({
        id: "run-2",
        attempt: 2,
        designRedo: { note: "Smaller", entry: "screen" },
      }),
      waiting({ requirements: REQUIREMENTS, result: "canceled" }),
    ];

    expect(unapprovedRequirementsOf(runs, gateOf(runs))?.runId).toBe("run-1");
  });

  test.each<[string, Waiting]>([
    [
      "approved requirements",
      waiting({
        requirements: {
          ...REQUIREMENTS,
          approvedAt: "2026-12-04T09:20:00.000Z",
          approvedEntry: null,
        },
      }),
    ],
    ["a run without requirements", waiting()],
    ["the gate of the requirements", waitingForRequirements()],
  ])("gives nothing for %s", (_case, run) => {
    expect(unapprovedRequirementsOf([run], gateOf([run]))).toBeUndefined();
  });

  test("gives nothing without a gate", () => {
    expect(unapprovedRequirementsOf([waiting()], undefined)).toBeUndefined();
  });
});

describe("gateConflictMessage", () => {
  const shown = DESIGN.digest;

  test("says that the folder is missing when the same document still waits", () => {
    expect(gateConflictMessage(shown, [waiting()])).toBe(
      APPROVAL_WORKTREE_MISSING_MESSAGE,
    );
  });

  test("tells to check the design again when another design waits now", () => {
    const next = waiting({ design: { ...DESIGN, digest: "e".repeat(64) } });

    expect(gateConflictMessage(shown, [next])).toBe(
      GATE_DOCUMENT_TEXTS.design.staleMessage,
    );
  });

  test("tells to check the requirements again when other requirements wait now", () => {
    const next = waitingForRequirements({
      requirements: { ...REQUIREMENTS, digest: "e".repeat(64) },
    });

    expect(gateConflictMessage(REQUIREMENTS.digest, [next])).toBe(
      GATE_DOCUMENT_TEXTS.requirements.staleMessage,
    );
  });

  test("says that the folder is missing when the same requirements still wait", () => {
    expect(
      gateConflictMessage(REQUIREMENTS.digest, [waitingForRequirements()]),
    ).toBe(APPROVAL_WORKTREE_MISSING_MESSAGE);
  });

  test("says nothing when the run already moved on", () => {
    expect(
      gateConflictMessage(shown, [waiting({ resumeRequested: true })]),
    ).toBeUndefined();
  });

  test("says nothing when the item is gone", () => {
    expect(gateConflictMessage(shown, undefined)).toBeUndefined();
  });

  test("says nothing about the requirements that the section did not show", () => {
    expect(
      gateConflictMessage(shown, [waiting({ requirements: REQUIREMENTS })]),
    ).toBe(APPROVAL_WORKTREE_MISSING_MESSAGE);
  });

  test("tells to check the requirements again when the requirements shown with the design changed", () => {
    const next = waiting({
      requirements: { ...REQUIREMENTS, digest: "e".repeat(64) },
    });

    expect(gateConflictMessage(shown, [next], REQUIREMENTS.digest)).toBe(
      GATE_DOCUMENT_TEXTS.requirements.staleMessage,
    );
  });

  test("says that the folder is missing when both documents shown still wait", () => {
    expect(
      gateConflictMessage(
        shown,
        [waiting({ requirements: REQUIREMENTS })],
        REQUIREMENTS.digest,
      ),
    ).toBe(APPROVAL_WORKTREE_MISSING_MESSAGE);
  });
});
