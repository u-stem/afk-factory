import { describe, expect, test } from "bun:test";

import type { Run } from "@/client/features/work-items/api/work-items-api";
import { CI_FILES_WORKTREE_MISSING_MESSAGE } from "@/client/features/work-items/lib/ci-file-text";
import {
  approvalEffectOf,
  approvedTextOf,
  criteriaOfDesign,
  gateConflictMessage,
  mockupKeyOf,
  mockupRedoTargetOf,
  mockupStateOf,
  recordedDocumentsOf,
  redoTargetOf,
  requirementsRedoTargetOf,
} from "@/client/features/work-items/lib/gate-review";
import { PLAIN_OVERVIEW } from "@/shared/design-overview.test-support";
import { REFUTATION_SAMPLE } from "@/shared/design-refutation.test-support";
import { GATE_DOCUMENT_TEXTS } from "@/shared/gate-document-text";
import { gateOf } from "@/shared/gate-review";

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

  test("tells that the judgement and the design disagree on whether the change is hard to undo", () => {
    expect(
      approvalEffectOf(
        { document: "design", content: DESIGN },
        together([]),
        true,
      ),
    ).toBe(
      "着手の前に、戻しにくい変更と判断しました。設計に「移行と戻し方」の節はありません。承認すると、要件と設計の両方を承認します。",
    );
  });

  test("tells once that the change is hard to undo when both say so", () => {
    expect(
      approvalEffectOf(
        {
          document: "design",
          content: {
            ...DESIGN,
            mockup: null,
            mockupVersion: 0,
            mockupRedoable: false,
            details: {
              impact: "None.",
              sections: [{ kind: "migration", text: "Copy, then switch." }],
            },
          },
        },
        together([]),
        true,
      ),
    ).toBe(
      "戻しにくい変更を含みます。承認すると、要件と設計の両方を承認します。",
    );
  });

  test("tells that a record of the refutation cannot be read", () => {
    expect(
      approvalEffectOf(
        {
          document: "design",
          content: {
            ...DESIGN,
            refutation: {
              ...REFUTATION_SAMPLE,
              outcome: "failed",
              reason: "unreadable_record",
              objections: [],
              dropped: [],
            },
          },
        },
        together([]),
      ),
    ).toStartWith("反証の記録を読み込めず、");
  });

  test("counts the MUST objections that are left first", () => {
    expect(
      approvalEffectOf(
        {
          document: "design",
          content: { ...DESIGN, refutation: REFUTATION_SAMPLE },
        },
        together([]),
      ),
    ).toBe(
      "直していない MUST の反論が1件あります。承認すると、要件と設計の両方を承認します。",
    );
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
      "承認すると、要件と設計の両方を承認します。サブタスクを2件追加し、このタスクはすべての完了を待ちます。",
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
      "承認すると、サブタスクを2件追加し、このタスクはすべての完了を待ちます。",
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
      "承認すると、サブタスクを1件追加し、このタスクはすべての完了を待ちます。承認すると、勧めのある点はその選択肢で進めます。",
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

  test("counts the MUST objections that are left, before the effect of the approval", () => {
    expect(
      approvalEffectOf({
        document: "design",
        content: {
          ...DESIGN,
          openQuestions: ["Which limit?"],
          refutation: REFUTATION_SAMPLE,
        },
      }),
    ).toBe(
      "直していない MUST の反論が1件あります。承認すると、勧めのある点はその選択肢で進めます。",
    );
  });

  test("tells that a design that writes how to move is hard to undo", () => {
    expect(
      approvalEffectOf({
        document: "design",
        content: {
          ...DESIGN,
          mockup: null,
          mockupVersion: 0,
          mockupRedoable: false,
          details: {
            impact: "None.",
            sections: [{ kind: "migration", text: "Copy, then switch." }],
          },
        },
      }),
    ).toBe("戻しにくい変更を含みます。");
  });

  test.each([
    [
      "is hard to undo",
      ["The notes are deleted."],
      "戻しにくい変更を含みます。",
    ],
    ["has nothing to tell", [], undefined],
  ])(
    "tells that a design whose list of what cannot be undone says so %s",
    (_name, irreversible, text) => {
      expect(
        approvalEffectOf({
          document: "design",
          content: {
            ...DESIGN,
            decision: {
              irreversible,
              personSteps: [],
              notDoing: [],
              alternatives: [],
            },
          },
        }),
      ).toBe(text);
    },
  );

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

describe("mockupRedoTargetOf", () => {
  const design = (
    mockupRedoable: boolean,
    mockup: NonNullable<Run["design"]>["mockup"] = null,
  ) => gateOf([waiting({ design: { ...DESIGN, mockupRedoable, mockup } })]);

  test.each([
    [
      "a drawn mockup",
      { outcome: "drawn", reason: null, assumptions: ["It is on the left."] },
      ["It is on the left."],
    ],
    ["no mockup", null, []],
  ] as const)(
    "targets the run and the design that the screen shows, with %s",
    (_name, mockup, assumptions) => {
      expect(mockupRedoTargetOf(design(true, mockup))).toEqual({
        runId: "run-1",
        digest: DESIGN.digest,
        assumptions,
      });
    },
  );

  test("targets nothing when the server takes no more notes, or no gate waits", () => {
    expect([
      mockupRedoTargetOf(design(false)),
      mockupRedoTargetOf(undefined),
    ]).toEqual([undefined, undefined]);
  });
});

describe("the mockup that an approval waits for", () => {
  const DRAWN = { outcome: "drawn", reason: null, assumptions: [] } as const;
  const design = (overrides: Partial<typeof DESIGN> = {}) =>
    ({
      document: "design",
      content: { ...DESIGN, mockup: DRAWN, ...overrides },
      run: { id: "run-1" },
    }) as const;
  const WITHOUT_MOCKUP = [
    [
      "requirements",
      {
        document: "requirements",
        content: REQUIREMENTS,
        run: { id: "run-1" },
      } as const,
    ],
    ["a design without a record of a mockup", design({ mockup: null })],
    [
      "a change without a screen",
      design({ mockup: { outcome: "not_needed", reason: "No screen." } }),
    ],
    [
      "a mockup that failed",
      design({ mockup: { outcome: "failed", reason: "agent_error" } }),
    ],
    [
      "a mockup that was skipped",
      design({ mockup: { outcome: "skipped", reason: "time_short" } }),
    ],
  ] as const;

  test.each(WITHOUT_MOCKUP)("is not there for %s", (_name, gate) => {
    expect([
      mockupKeyOf(gate, "run-1"),
      mockupStateOf(gate, undefined),
      mockupStateOf(gate, { key: "run-1:0", state: "loading" }),
    ]).toEqual([undefined, undefined, undefined]);
  });

  test("has another key for another version and for another run", () => {
    const keys = [
      mockupKeyOf(design(), "run-1"),
      mockupKeyOf(design({ mockupVersion: 1 }), "run-1"),
      mockupKeyOf(design(), "run-2"),
    ];

    expect(new Set(keys).size).toBe(3);
    expect(keys).not.toContain(undefined);
  });

  test.each(["loading", "failed", "shown"] as const)(
    "is in the state that was told for it, and loads until then (%s)",
    (state) => {
      const gate = design({ mockupVersion: 1 });
      const told = (shown: typeof gate) => ({
        key: mockupKeyOf(shown, "run-1") ?? "",
        state,
      });

      expect([
        mockupStateOf(gate, told(gate)),
        mockupStateOf(gate, told(design())),
        mockupStateOf(gate, undefined),
      ]).toEqual([state, "loading", "loading"]);
    },
  );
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

describe("approvalEffectOf with questions that a person answers", () => {
  const question = (point: string) => ({
    text: "Which?",
    options: [],
    recommended: null,
    reason: "",
    points: [point],
  });
  const gate = (openQuestions: string[]) =>
    ({ document: "design", content: { ...DESIGN, openQuestions } }) as const;

  test("says nothing about the points that are asked as questions", () => {
    expect(
      approvalEffectOf(gate(["Which component?"]), undefined, false, {
        questions: [question("Which component?")],
        unanswered: { recommended: 0, open: 0 },
      }),
    ).toBeUndefined();
  });

  test("counts only the points that no question holds", () => {
    expect(
      approvalEffectOf(
        gate(["Which component?", "Who?"]),
        {
          runId: "run-1",
          content: { ...REQUIREMENTS, openQuestions: ["Which licence?"] },
        },
        false,
        {
          questions: [question("Which component?"), question("Which licence?")],
          unanswered: { recommended: 0, open: 0 },
        },
      ),
    ).toBe(
      "承認すると、要件と設計の両方を承認します。決まっていない点（設計1件）は、勧めのある点をその選択肢で進めます。",
    );
  });

  test.each([
    ["the design alone", undefined, ""],
    [
      "both documents",
      { runId: "run-1", content: { ...REQUIREMENTS, openQuestions: [] } },
      "承認すると、要件と設計の両方を承認します。",
    ],
  ])(
    "tells for %s what a question without an answer can cause",
    (_name, requirements, before) => {
      expect(
        approvalEffectOf(gate(["Who?"]), requirements, false, {
          questions: [question("Who?")],
          unanswered: { recommended: 0, open: 1 },
        }),
      ).toBe(
        `${before}未回答の点が1件あり、実装の途中で止まることがあります。`,
      );
    },
  );

  test.each([
    [
      { recommended: 1, open: 0 },
      "未回答の点が1件あり、おすすめの選択肢で進めます。",
    ],
    [
      { recommended: 1, open: 2 },
      "未回答の点が3件あります。1件はおすすめの選択肢で進め、2件は実装の途中で止まることがあります。",
    ],
  ])("tells what happens to the questions left as %j", (unanswered, text) => {
    expect(
      approvalEffectOf(gate(["Who?"]), undefined, false, {
        questions: [question("Who?")],
        unanswered,
      }),
    ).toBe(text);
  });
});

describe("approvalEffectOf with an overview that tells what cannot be undone", () => {
  const MIGRATING = {
    impact: "None.",
    sections: [{ kind: "migration", text: "The column goes." }],
  } as const;

  const effectOf = (
    changed: Partial<typeof PLAIN_OVERVIEW>,
    options: { readonly migrates: boolean; readonly judged: boolean },
  ) =>
    approvalEffectOf(
      {
        document: "design",
        content: {
          ...DESIGN,
          details: options.migrates
            ? { ...MIGRATING, sections: [...MIGRATING.sections] }
            : null,
          overview: { ...PLAIN_OVERVIEW, ...changed },
        },
      },
      undefined,
      options.judged,
    );

  test.each<[string, Partial<typeof PLAIN_OVERVIEW>]>([
    ["what cannot be undone", { irreversible: ["The notes are gone"] }],
    ["what an earlier version cannot do", { rollback: "It cannot be read" }],
  ])("says nothing more when the overview tells %s", (_name, changed) => {
    expect(effectOf(changed, { migrates: true, judged: true })).toBeUndefined();
  });

  test("points to the section of the migration that the overview does not tell", () => {
    expect(effectOf({}, { migrates: true, judged: true })).toBe(
      "設計に「移行と戻し方」の節があります。全文で確認してください。",
    );
  });

  test("points to the full text when the overview does not hold what was expected to be hard to undo", () => {
    expect(effectOf({}, { migrates: false, judged: true })).toBe(
      "着手の前に、戻しにくい変更と判断しましたが、上の要点に、取り返しがつかないことは挙がっていません。全文で確認してください。",
    );
  });

  test("says nothing about a change that nobody expected to be hard to undo", () => {
    expect(effectOf({}, { migrates: false, judged: false })).toBeUndefined();
  });
});
