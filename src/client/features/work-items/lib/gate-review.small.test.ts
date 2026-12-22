import { describe, expect, test } from "bun:test";

import type { Run } from "@/client/features/work-items/api/work-items-api";
import { CI_FILES_WORKTREE_MISSING_MESSAGE } from "@/client/features/work-items/lib/ci-file-text";
import {
  approvalEffectOf,
  approvedTextOf,
  criteriaOfDesign,
  gateConflictMessage,
  recordedDocumentsOf,
  redoTargetOf,
  requirementsRedoTargetOf,
  unapprovedRequirementsOf,
} from "@/client/features/work-items/lib/gate-review";
import { GATE_DOCUMENT_TEXTS } from "@/shared/gate-document-text";
import { gateOf } from "@/shared/gate-review";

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
  split: null,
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
  | "attempt"
  | "designRedo"
  | "continuesInputRequest"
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
        recordedDocumentsOf(BOTH, [{ runId: "run-1", document: "design" }]).map(
          (recorded) => recorded.document,
        ),
      ).toEqual(["requirements"]);
    });

    test("keeps the document that the section does not show", () => {
      expect(
        recordedDocumentsOf(BOTH, [
          { runId: "run-1", document: "requirements" },
        ]).map((recorded) => recorded.document),
      ).toEqual(["design"]);
    });

    test("keeps both documents of a run that the section does not show", () => {
      expect(
        recordedDocumentsOf(BOTH, [{ runId: "run-2", document: "design" }]).map(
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

  test("says nothing about the requirements that the section did not show", () => {
    expect(
      gateConflictMessage(shown, [waiting({ requirements: REQUIREMENTS })]),
    ).toBe(CI_FILES_WORKTREE_MISSING_MESSAGE);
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
    ).toBe(CI_FILES_WORKTREE_MISSING_MESSAGE);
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
      waiting({ id: "run-2", attempt: 2, designRedo: { note: "Smaller" } }),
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

describe("approvalEffectOf with requirements that wait with the design", () => {
  const together = (openQuestions: string[]) => ({
    runId: "run-1",
    content: { ...REQUIREMENTS, openQuestions },
  });

  test("always tells that one approval takes both documents", () => {
    expect(
      approvalEffectOf({ document: "design", content: DESIGN }, together([])),
    ).toBe("承認すると、要件と設計の両方を承認します。");
  });

  test("counts the open questions of both documents", () => {
    expect(
      approvalEffectOf(
        {
          document: "design",
          content: { ...DESIGN, openQuestions: ["a", "b"] },
        },
        together(["c"]),
      ),
    ).toBe(
      "承認すると、要件と設計の両方を承認します。決まっていない点（要件1件、設計2件）は、勧めのある点をその選択肢で進めます。",
    );
  });

  test("leaves out a document without open questions from the counts", () => {
    expect(
      approvalEffectOf(
        { document: "design", content: DESIGN },
        together(["c"]),
      ),
    ).toContain("決まっていない点（要件1件）は");
  });

  test("leaves out requirements without open questions from the counts", () => {
    expect(
      approvalEffectOf(
        { document: "design", content: { ...DESIGN, openQuestions: ["a"] } },
        together([]),
      ),
    ).toContain("決まっていない点（設計1件）は");
  });

  test("tells about the children between the two", () => {
    expect(
      approvalEffectOf(
        {
          document: "design",
          content: {
            ...DESIGN,
            split: {
              noSplitReason: "",
              children: [1, 2].map((order) => ({
                title: "T",
                description: "D",
                criteria: [order],
                order,
                dependsOn: [],
              })),
            },
          },
        },
        together([]),
      ),
    ).toBe(
      "承認すると、要件と設計の両方を承認します。子の作業項目を2件足し、この項目は子がすべて完了するのを待ちます。",
    );
  });
});

describe("approvalEffectOf", () => {
  const child = (order: number) => ({
    title: "T",
    description: "D",
    criteria: [order],
    order,
    dependsOn: [],
  });

  test("tells that the approval adds the children when the design splits the item", () => {
    expect(
      approvalEffectOf({
        document: "design",
        content: {
          ...DESIGN,
          openQuestions: [],
          split: { children: [child(1), child(2)], noSplitReason: "" },
        },
      }),
    ).toBe(
      "承認すると、子の作業項目を2件足し、この項目は子がすべて完了するのを待ちます。",
    );
  });

  test("tells both effects in one paragraph, the split first", () => {
    expect(
      approvalEffectOf({
        document: "design",
        content: {
          ...DESIGN,
          openQuestions: ["Which limit?"],
          split: { children: [child(1)], noSplitReason: "" },
        },
      }),
    ).toBe(
      "承認すると、子の作業項目を1件足し、この項目は子がすべて完了するのを待ちます。承認すると、勧めのある点はその選択肢で進めます。",
    );
  });

  test("says nothing for a design that keeps the item whole", () => {
    expect(
      approvalEffectOf({
        document: "design",
        content: {
          ...DESIGN,
          openQuestions: [],
          split: { children: [], noSplitReason: "Small" },
        },
      }),
    ).toBeUndefined();
  });

  test("tells what the approval of a design means when open questions remain", () => {
    expect(
      approvalEffectOf({
        document: "design",
        content: { ...DESIGN, openQuestions: ["Which limit?"] },
      }),
    ).toBe("承認すると、勧めのある点はその選択肢で進めます。");
  });

  test("tells what the approval of requirements means when open questions remain", () => {
    expect(
      approvalEffectOf({
        document: "requirements",
        content: { ...REQUIREMENTS, openQuestions: ["Which limit?"] },
      }),
    ).toBe("承認すると、勧めのある点はその選択肢で進めます。");
  });

  test("says nothing without open questions", () => {
    expect(
      approvalEffectOf({ document: "design", content: DESIGN }),
    ).toBeUndefined();
  });
});

describe("criteriaOfDesign", () => {
  type Written = Parameters<typeof criteriaOfDesign>[0][number];
  // 実行の回は、ID の番号と同じにする。
  const written = (id: string, overrides: Partial<Written> = {}): Written => ({
    id,
    attempt: Number(id.replace("run-", "")),
    requirements: null,
    designRedo: null,
    continuesInputRequest: null,
    ...overrides,
  });
  const requirements = (criterion: string) => ({
    ...REQUIREMENTS,
    acceptanceCriteria: [criterion],
  });

  test("reads the requirements of the run itself, not of a newer or an older run", () => {
    expect(
      criteriaOfDesign(
        [
          written("run-3", { requirements: requirements("newer") }),
          written("run-2", { requirements: requirements("own") }),
          written("run-1", { requirements: requirements("older") }),
        ],
        "run-2",
      ),
    ).toEqual(["own"]);
  });

  test("goes back over a redo of the design and a continuation after a stop", () => {
    expect(
      criteriaOfDesign(
        [
          written("run-3", { designRedo: { note: "Smaller" } }),
          written("run-2", {
            continuesInputRequest: { id: "stop-1", note: "Go on" },
          }),
          written("run-1", { requirements: requirements("inherited") }),
        ],
        "run-3",
      ),
    ).toEqual(["inherited"]);
  });

  test("goes back by the attempts, not by the order of the list", () => {
    expect(
      criteriaOfDesign(
        [
          written("run-1", { requirements: requirements("first") }),
          written("run-3", { designRedo: { note: "Smaller" } }),
          written("run-2", { requirements: requirements("second") }),
        ],
        "run-3",
      ),
    ).toEqual(["second"]);
  });

  test("does not go back over a run that had to write its own requirements", () => {
    expect(
      criteriaOfDesign(
        [
          written("run-2"),
          written("run-1", { requirements: requirements("of another flow") }),
        ],
        "run-2",
      ),
    ).toEqual([]);
  });

  test("finds nothing when no run is left to go back to, or the run is unknown", () => {
    const runs = [written("run-1", { designRedo: { note: "Smaller" } })];

    expect([
      criteriaOfDesign(runs, "run-1"),
      criteriaOfDesign(runs, "run-9"),
    ]).toEqual([[], []]);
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

  test("marks a redo from a gate that shows both documents", () => {
    expect(
      requirementsRedoTargetOf(withDigest("a".repeat(64)), {
        runId: "run-1",
        content: REQUIREMENTS,
      })?.combined,
    ).toBe(true);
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
