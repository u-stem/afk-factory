import { describe, expect, test } from "bun:test";

import type { Run } from "@/client/features/work-items/api/work-items-api";
import { CI_FILES_WORKTREE_MISSING_MESSAGE } from "@/client/features/work-items/lib/ci-file-text";
import {
  approvalEffectOf,
  approvedTextOf,
  gateConflictMessage,
  gateOf,
  recordedDocumentsOf,
  redoTargetOf,
  requirementsRedoTargetOf,
} from "@/client/features/work-items/lib/gate-review";
import { GATE_DOCUMENT_TEXTS } from "@/shared/gate-document-text";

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

const REQUIREMENTS: NonNullable<Run["requirements"]> = {
  summary: "Readers can search the posts by title",
  acceptanceCriteria: ["Typing narrows the list to matching titles"],
  outOfScope: [],
  openQuestions: [],
  digest: "f".repeat(64),
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: "2026-12-04T09:10:00.000Z",
  approvedAt: null,
  redoable: false,
};

type Waiting = Pick<
  Run,
  | "id"
  | "result"
  | "pauseReason"
  | "resumeRequested"
  | "requirements"
  | "design"
>;

// 設計の確認を待っている実行。判断に使う項目だけを持つ。
function waiting(overrides: Partial<Waiting> = {}): Waiting {
  return {
    id: "run-1",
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

describe("recordedDocumentsOf", () => {
  test("lists the requirements before the design", () => {
    expect(
      recordedDocumentsOf({
        id: "run-1",
        requirements: REQUIREMENTS,
        design: DESIGN,
      }).map((recorded) => recorded.document),
    ).toEqual(["requirements", "design"]);
  });

  test("leaves out a document that the run did not record", () => {
    expect(
      recordedDocumentsOf({
        id: "run-1",
        requirements: null,
        design: DESIGN,
      }).map((recorded) => recorded.document),
    ).toEqual(["design"]);
  });

  describe("while a section shows a document of the run", () => {
    const BOTH = { id: "run-1", requirements: REQUIREMENTS, design: DESIGN };

    test("leaves out only the document that the section shows", () => {
      expect(
        recordedDocumentsOf(BOTH, { runId: "run-1", document: "design" }).map(
          (recorded) => recorded.document,
        ),
      ).toEqual(["requirements"]);
    });

    test("keeps the document that the section does not show", () => {
      expect(
        recordedDocumentsOf(BOTH, {
          runId: "run-1",
          document: "requirements",
        }).map((recorded) => recorded.document),
      ).toEqual(["design"]);
    });

    test("keeps both documents of a run that the section does not show", () => {
      expect(
        recordedDocumentsOf(BOTH, { runId: "run-2", document: "design" }).map(
          (recorded) => recorded.document,
        ),
      ).toEqual(["requirements", "design"]);
    });
  });

  test("lists nothing for a run without documents", () => {
    expect(
      recordedDocumentsOf({ id: "run-1", requirements: null, design: null }),
    ).toEqual([]);
  });
});

describe("approvedTextOf", () => {
  const NOW = Date.parse("2026-12-15T03:00:00.000Z");

  test("says when a person approved the document", () => {
    expect(
      approvedTextOf({ approvedAt: "2026-12-14T15:20:00.000Z" }, NOW),
    ).toContain("に承認");
  });

  test("says nothing for a document that nobody approved", () => {
    expect(approvedTextOf({ approvedAt: null }, NOW)).toBeUndefined();
  });
});

describe("gateConflictMessage", () => {
  const shown = DESIGN.digest;

  test("says that the folder is missing when the same document still waits", () => {
    expect(gateConflictMessage(shown, [waiting()])).toBe(
      CI_FILES_WORKTREE_MISSING_MESSAGE,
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
    ).toBe(CI_FILES_WORKTREE_MISSING_MESSAGE);
  });

  test("says nothing when the run already moved on", () => {
    expect(
      gateConflictMessage(shown, [waiting({ resumeRequested: true })]),
    ).toBeUndefined();
  });

  test("says nothing when the item is gone", () => {
    expect(gateConflictMessage(shown, undefined)).toBeUndefined();
  });
});

describe("approvalEffectOf", () => {
  test("tells what the approval of a design means when open questions remain", () => {
    expect(
      approvalEffectOf({
        document: "design",
        content: { ...DESIGN, openQuestions: ["Which limit?"] },
      }),
    ).toBe("承認すると設計が勧める選択肢で進めます。");
  });

  test("tells what the approval of requirements means when open questions remain", () => {
    expect(
      approvalEffectOf({
        document: "requirements",
        content: { ...REQUIREMENTS, openQuestions: ["Which limit?"] },
      }),
    ).toBe("承認すると要件が勧める選択肢で進めます。");
  });

  test("says nothing without open questions", () => {
    expect(
      approvalEffectOf({ document: "design", content: DESIGN }),
    ).toBeUndefined();
  });
});

describe("redoTargetOf", () => {
  test("targets the document that the gate shows, at the gate of the design", () => {
    expect(redoTargetOf(gateOf([waiting()]))).toEqual({
      document: "design",
      gate: "design",
      runId: "run-1",
      digest: DESIGN.digest,
    });
  });

  test("targets the document that the gate shows, at the gate of the requirements", () => {
    expect(redoTargetOf(gateOf([waitingForRequirements()]))).toEqual({
      document: "requirements",
      gate: "requirements",
      runId: "run-1",
      digest: REQUIREMENTS.digest,
    });
  });

  test("targets nothing without a gate", () => {
    expect(redoTargetOf(undefined)).toBeUndefined();
  });
});

describe("requirementsRedoTargetOf", () => {
  const withDigest = (
    digest: string | null,
    overrides: Partial<Waiting> = {},
  ) =>
    gateOf([{ ...waiting(overrides), requirementsRedoDigestAtDesign: digest }]);

  test("targets the requirements that the server named, from the gate of the design", () => {
    expect(requirementsRedoTargetOf(withDigest("a".repeat(64)))).toEqual({
      document: "requirements",
      gate: "design",
      runId: "run-1",
      digest: "a".repeat(64),
    });
  });

  test("targets nothing when the server named no requirements", () => {
    expect(requirementsRedoTargetOf(withDigest(null))).toBeUndefined();
  });

  test("targets nothing at the gate of the requirements", () => {
    expect(
      requirementsRedoTargetOf(
        gateOf([
          {
            ...waitingForRequirements(),
            requirementsRedoDigestAtDesign: "a".repeat(64),
          },
        ]),
      ),
    ).toBeUndefined();
  });

  test("targets nothing without a gate", () => {
    expect(requirementsRedoTargetOf(undefined)).toBeUndefined();
  });
});
