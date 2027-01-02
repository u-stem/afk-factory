import { describe, expect, test } from "bun:test";

import type { Run } from "@/server/application/ports/run-repository";
import type {
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import {
  createRedoGateDocument,
  type RedoGateDocument,
} from "@/server/application/redo-gate-document";
import type { RunDesign } from "@/server/domain/design";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { FlowPattern, PatternChooser } from "@/server/domain/flow-pattern";
import {
  DOCUMENT_LIMITS,
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENTS,
  GATE_REDO_LIMITS,
  type GateDocument,
} from "@/server/domain/gate-document";
import type { ProductRunLimits } from "@/server/domain/product-run-limits";
import type { RunRequirements } from "@/server/domain/requirements";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const AT = new Date("2026-12-06T09:00:00.000Z");
const NOW = new Date("2026-12-06T09:10:00.000Z");
const DIGEST = "d".repeat(64);

const BASE_RUN: Run = {
  extensionRepository: "acme/ext",
  extensionSha: "e".repeat(40),
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  repositoryId: "R_1",
  branch: "feature/afk-1",
  startedAt: AT,
  pattern: "design_first",
  startSha: "a".repeat(40),
  phase: "designing",
  fixCount: 0,
  result: "paused",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: "design_review",
  pausedAt: AT,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: "main",
  heldSha: null,
  heldAt: null,
  pushAllowedSha: null,
  pushAllowedAt: null,
  pushAllowedEntry: null,
  closeReason: null,
  closeEntry: null,
  humanCommitCount: null,
  originRunId: null,
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  report: null,
  reportUnreadable: false,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  autoReviewReasons: null,
  targetSha: null,
  conflictHeadSha: null,
  placeKind: null,
};

// 文書の記録のうち、やり直しが見る欄。要件と設計で同じである。
type Recorded = {
  readonly digest: string;
  readonly approvedAt: Date | null;
  readonly approvedDigest: string | null;
};

const RECORDED: Recorded = {
  digest: DIGEST,
  approvedAt: null,
  approvedDigest: null,
};

// 見ない欄を足して、要件と設計の記録にする。
function asRequirements(recorded: Recorded): RunRequirements {
  return {
    ...recorded,
    approvedEntry: null,
    runId: "run-1",
    summary: "Search the posts by title",
    acceptanceCriteria: ["The list narrows to matching titles"],
    constraints: [],
    outOfScope: [],
    openQuestions: [],
    costUsd: 0.5,
    activeMs: 4000,
    createdAt: AT,
  };
}

function asDesign(recorded: Recorded): RunDesign {
  return {
    ...recorded,
    approvedEntry: null,
    runId: "run-1",
    summary: "Add a search box",
    approach: "Filter the posts by title.",
    files: [],
    openQuestions: [],
    costUsd: 0.5,
    activeMs: 4000,
    createdAt: AT,
  };
}

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 1,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: "acme/web",
  pattern: "design_first",
  status: "paused",
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

// やり直しの新しい実行の回を持つ、やり直しの並び。
function redosAt(options: {
  readonly redone?: number;
  readonly designRedoAttempts?: readonly number[];
}) {
  const attempts =
    options.designRedoAttempts ??
    Array.from({ length: options.redone ?? 0 }, () => 2);
  return attempts.map((attempt, index) => ({
    runId: `redo-${index}`,
    previousRunId: "run-0",
    note: "keep",
    entry: null,
    createdAt: AT,
    attempt,
  }));
}

type Redo = Parameters<WorkItemRepository["redoGate"]>[0];

function setUpFor(
  document: GateDocument,
  options: {
    readonly run?: Run;
    readonly status?: WorkItemStatus | null;
    readonly recorded?: Recorded | null;
    readonly redone?: number;
    // 今の要件を書いた実行の回(設計のやり直しの数え始め)と、設計のやり直しで足した実行の回。
    readonly requirementsAttempt?: number;
    readonly designRedoAttempts?: readonly number[];
    readonly settings?: Partial<FactorySettings>;
    /** タスクのプロダクトの、実行の上限の上書き。省くと、プロダクトの行がない。 */
    readonly runLimits?: ProductRunLimits;
    /** タスクのプロダクトの ID。省くと、プロダクトが決まっていない。 */
    readonly productId?: string;
    /** タスクのプロダクトを消してあるか。消してあると、タスクの効いているプロダクトは未定になる。 */
    readonly productDeleted?: boolean;
    /** タスクのパターンを選んだもの。省くと、誰も選んでいない。 */
    readonly chooser?: PatternChooser;
    readonly worktree?: boolean;
    readonly written?: boolean;
    // 作業のフォルダを確かめて待つ間に、ほかの要求が書き換えた後の値。
    readonly runAfterCheck?: Run;
    readonly statusAfterCheck?: WorkItemStatus;
    readonly recordedAfterCheck?: Recorded | null;
  } = {},
) {
  const written: Redo[] = [];
  const worktrees: string[] = [];
  const started = { count: 0 };
  const state = {
    status: options.status === undefined ? "paused" : options.status,
    run: options.run ?? waitingOf(document),
    recorded: options.recorded === undefined ? RECORDED : options.recorded,
  };
  const use: RedoGateDocument = createRedoGateDocument({
    workItems: {
      findById: () =>
        state.status === null
          ? undefined
          : {
              ...ITEM,
              productId: options.productId ?? ITEM.productId,
              effectiveProductId:
                options.productDeleted === true
                  ? null
                  : (options.productId ?? ITEM.effectiveProductId),
              patternChosenBy: options.chooser ?? null,
              status: state.status,
            },
      redoGate: (input) => {
        written.push(input);
        return options.written ?? true;
      },
    },
    runs: { findById: () => state.run, countByWorkItem: () => 1 },
    // 確かめる文書の保存先だけが、記録とやり直しを持つ。もう一方は、何も持たない。
    runDesigns: {
      findByRun: () =>
        document === "design" && state.recorded !== null
          ? asDesign(state.recorded)
          : undefined,
      findLatestOfFlow: () =>
        document === "design" && state.recorded !== null
          ? { ...asDesign(state.recorded), attempt: 1 }
          : undefined,
    },
    runRequirements: {
      findByRun: () =>
        document === "requirements" && state.recorded !== null
          ? asRequirements(state.recorded)
          : undefined,
      findLatestOfFlow: () => {
        if (document === "requirements") {
          return state.recorded !== null
            ? { ...asRequirements(state.recorded), attempt: 1 }
            : undefined;
        }
        return options.requirementsAttempt === undefined
          ? undefined
          : {
              ...asRequirements({ ...RECORDED, approvedAt: AT }),
              attempt: options.requirementsAttempt,
            };
      },
    },
    designRedos: {
      listInFlow: () => (document === "design" ? redosAt(options) : []),
    },
    requirementsRedos: {
      listInFlow: () => (document === "requirements" ? redosAt(options) : []),
    },
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, ...options.settings }),
    },
    products: { findRunLimits: () => options.runLimits },
    git: {
      hasWorktree: async (path) => {
        worktrees.push(path);
        state.run = options.runAfterCheck ?? state.run;
        state.status = options.statusAfterCheck ?? state.status;
        state.recorded =
          options.recordedAfterCheck === undefined
            ? state.recorded
            : options.recordedAfterCheck;
        return options.worktree ?? true;
      },
    },
    dirs: { runs: "/data/runs" },
    clock: { now: () => NOW },
    ids: { generate: () => "run-2" },
    onMayStart: () => {
      started.count += 1;
    },
  });
  const redo = (
    workItemId: string,
    runId: string,
    input: {
      readonly digest: string;
      readonly note: string;
      readonly entry?: "screen" | "phone" | "mcp";
    },
  ) => use(document, workItemId, runId, { entry: "screen", ...input });
  return { redo, written, worktrees, started };
}

// 文書ごとの、その文書だけを書くパターン。
const PATTERNS = {
  requirements: "requirements_first",
  design: "design_first",
} as const satisfies Record<GateDocument, FlowPattern>;

// 文書の門で止めた実行。
function waitingOf(document: GateDocument): Run {
  return {
    ...BASE_RUN,
    pattern: PATTERNS[document],
    phase: GATE_DOCUMENTS[document].phase,
    pauseReason: GATE_DOCUMENTS[document].reviewReason,
  };
}

const INPUT = { digest: DIGEST, note: "  keep the API as it is\n" };

describe.each(GATE_DOCUMENT_NAMES)(
  "createRedoGateDocument for the %s",
  (document) => {
    const WAITING = waitingOf(document);
    const setUp = (options: Parameters<typeof setUpFor>[1] = {}) =>
      setUpFor(document, options);

    test("keeps the entry that the note came from", async () => {
      const { redo, written } = setUp();

      await redo("item-1", "run-1", { ...INPUT, entry: "mcp" });

      expect(written[0]?.entry).toBe("mcp");
    });

    test("redoes the document that the person saw", async () => {
      const { redo, written } = setUp();

      await redo("item-1", "run-1", INPUT);

      expect(written[0]?.document).toBe(document);
    });

    test("adds a run that redoes the document, next to the stopped run", async () => {
      const { redo, written } = setUp();

      await redo("item-1", "run-1", INPUT);

      expect(written[0]?.previousRunId).toBe("run-1");
    });

    test("gives the run the worktree, the branch and the start commit of the stopped run", async () => {
      const { redo, written } = setUp();

      await redo("item-1", "run-1", INPUT);

      expect(written[0]?.run).toEqual({
        id: "run-2",
        workItemId: "item-1",
        attempt: 2,
        repository: "acme/web",
        repositoryId: "R_1",
        branch: "feature/afk-1",
        startedAt: NOW,
        extensionRepository: "acme/ext",
        extensionSha: "e".repeat(40),
        pattern: PATTERNS[document],
        commitSignature: DEFAULT_FACTORY_SETTINGS.commitSignature,
        recording: false,
        continuesRunId: "run-1",
        startSha: "a".repeat(40),
        defaultBranch: "main",
      });
    });

    test("records the signature of the settings, not of the stopped run", async () => {
      const { redo, written } = setUp({
        run: { ...WAITING, commitSignature: "By: the earlier setting" },
        settings: { commitSignature: "By: the setting" },
      });

      await redo("item-1", "run-1", INPUT);

      expect(written[0]?.run.commitSignature).toBe("By: the setting");
    });

    test("copies the choice to keep a recording from the stopped run", async () => {
      const { redo, written } = setUp({ run: { ...WAITING, recording: true } });

      await redo("item-1", "run-1", INPUT);

      expect(written[0]?.run.recording).toBe(true);
    });

    test("keeps the worktree of the first run of the flow when the stopped run is a redo itself", async () => {
      const { redo, written } = setUp({
        run: { ...WAITING, id: "run-2", continuesRunId: "run-1" },
      });

      await redo("item-1", "run-2", INPUT);

      expect(written[0]?.run.continuesRunId).toBe("run-1");
    });

    test("writes the note without the spaces around it", async () => {
      const { redo, written } = setUp();

      await redo("item-1", "run-1", INPUT);

      expect(written[0]?.note).toBe("keep the API as it is");
    });

    test("writes the history of a human redo, attached to the new run", async () => {
      const { redo, written } = setUp();

      await redo("item-1", "run-1", INPUT);

      expect(written[0]?.change).toEqual({
        at: NOW,
        actor: "human",
        reason: GATE_DOCUMENTS[document].redone,
        runId: "run-2",
      } satisfies StatusChange);
    });

    test("answers ok", async () => {
      const { redo } = setUp();

      expect(await redo("item-1", "run-1", INPUT)).toEqual({ ok: true });
    });

    test("asks to start after the redo", async () => {
      const { redo, started } = setUp();

      await redo("item-1", "run-1", INPUT);

      expect(started.count).toBe(1);
    });

    test("checks the worktree of the first run of the flow", async () => {
      const { redo, worktrees } = setUp({
        run: { ...WAITING, id: "run-2", continuesRunId: "run-1" },
      });

      await redo("item-1", "run-2", INPUT);

      expect(worktrees).toEqual(["/data/runs/run-1/worktree"]);
    });

    test("refuses a note of spaces only", async () => {
      const { redo } = setUp();

      expect(
        await redo("item-1", "run-1", { digest: DIGEST, note: " " }),
      ).toEqual({
        ok: false,
        reason: "invalid",
        errors: [{ field: "note", code: "required" }],
      });
    });

    test("refuses a note of invisible characters only", async () => {
      const { redo } = setUp();

      expect(
        await redo("item-1", "run-1", {
          digest: DIGEST,
          note: "\u200B\u202E \u{E0041}",
        }),
      ).toEqual({
        ok: false,
        reason: "invalid",
        errors: [{ field: "note", code: "required" }],
      });
    });

    test("refuses a note over the limit", async () => {
      const { redo } = setUp();
      const note = "a".repeat(GATE_REDO_LIMITS.noteMaxLength + 1);

      expect(await redo("item-1", "run-1", { digest: DIGEST, note })).toEqual({
        ok: false,
        reason: "invalid",
        errors: [
          {
            field: "note",
            code: "too_long",
            max: GATE_REDO_LIMITS.noteMaxLength,
          },
        ],
      });
    });

    test("writes nothing for a note it refuses", async () => {
      const { redo, written } = setUp();

      await redo("item-1", "run-1", { digest: DIGEST, note: "" });

      expect(written).toEqual([]);
    });

    test("answers not found for an item that is gone", async () => {
      const { redo } = setUp({ status: null });

      expect(await redo("item-1", "run-1", INPUT)).toEqual({
        ok: false,
        reason: "not_found",
      });
    });

    test("answers not found for a run of another item", async () => {
      const { redo } = setUp({ run: { ...WAITING, workItemId: "item-2" } });

      expect(await redo("item-1", "run-1", INPUT)).toEqual({
        ok: false,
        reason: "not_found",
      });
    });

    test.each([
      ["an item that is not paused", { status: "running" as const }],
      [
        "a run that is not paused",
        { run: { ...WAITING, result: "running" as const } },
      ],
      [
        "a run that paused for another reason",
        { run: { ...WAITING, pauseReason: "user" as const } },
      ],
      [
        "a run that already has a request to resume",
        { run: { ...WAITING, resumeRequestedAt: AT } },
      ],
      [
        "a run that has no start commit",
        { run: { ...WAITING, startSha: null } },
      ],
      ["a run without the document", { recorded: null }],
      [
        "a document that another digest names",
        { recorded: { ...RECORDED, digest: "e".repeat(64) } },
      ],
      [
        "a document that a person approved",
        { recorded: { ...RECORDED, approvedAt: AT, approvedDigest: DIGEST } },
      ],
      [
        "a run at the gate of the other document",
        {
          run: {
            ...WAITING,
            pauseReason:
              document === "design" ? "requirements_review" : "design_review",
          } as const,
        },
      ],
      [
        "a flow that reached the limit of redos",
        { redone: GATE_REDO_LIMITS.limit },
      ],
      [
        "a flow that reached a limit that was lowered",
        { redone: 1, settings: { gateRedoLimit: 1 } },
      ],
    ])("answers a conflict for %s", async (_case, options) => {
      const { redo } = setUp(options);

      expect(await redo("item-1", "run-1", INPUT)).toEqual({
        ok: false,
        reason: "conflict",
      });
    });

    test("answers worktree missing when the worktree is gone", async () => {
      const { redo } = setUp({ worktree: false });

      expect(await redo("item-1", "run-1", INPUT)).toEqual({
        ok: false,
        reason: "worktree_missing",
      });
    });

    test.each([
      ["the money", { budgetUsd: DOCUMENT_LIMITS[document].reserveUsd }],
      [
        "the time",
        { timeLimitMinutes: DOCUMENT_LIMITS[document].reserveMs / 60_000 },
      ],
    ])(
      "answers unaffordable when the limit of %s is below the reserve",
      async (_case, settings) => {
        const { redo } = setUp({ settings });

        expect(await redo("item-1", "run-1", INPUT)).toEqual({
          ok: false,
          reason: "unaffordable",
        });
      },
    );

    test("answers unaffordable when the product lowers the limit below the reserve", async () => {
      const { redo } = setUp({
        productId: "product-1",
        runLimits: {
          timeLimitMinutes: null,
          budgetUsd: DOCUMENT_LIMITS[document].reserveUsd,
        },
      });

      expect(await redo("item-1", "run-1", INPUT)).toEqual({
        ok: false,
        reason: "unaffordable",
      });
    });

    test("counts the factory limit when the product of the item is deleted", async () => {
      const { redo } = setUp({
        productId: "product-1",
        productDeleted: true,
        runLimits: {
          timeLimitMinutes: null,
          budgetUsd: DOCUMENT_LIMITS[document].reserveUsd,
        },
      });

      expect(await redo("item-1", "run-1", INPUT)).toMatchObject({ ok: true });
    });

    test("counts the limit of the product when the factory limit is below the reserve", async () => {
      const { redo } = setUp({
        productId: "product-1",
        settings: { budgetUsd: DOCUMENT_LIMITS[document].reserveUsd },
        runLimits: { timeLimitMinutes: null, budgetUsd: 100 },
      });

      expect(await redo("item-1", "run-1", INPUT)).toMatchObject({ ok: true });
    });

    test("leaves the run at the gate untouched when the document is not affordable", async () => {
      const { redo, written } = setUp({
        settings: { budgetUsd: DOCUMENT_LIMITS[document].reserveUsd },
      });

      await redo("item-1", "run-1", INPUT);

      expect(written).toEqual([]);
    });

    test("writes nothing when the worktree is gone", async () => {
      const { redo, written } = setUp({ worktree: false });

      await redo("item-1", "run-1", INPUT);

      expect(written).toEqual([]);
    });

    test("answers a conflict when the run was approved while it waited for the worktree", async () => {
      const { redo } = setUp({
        runAfterCheck: { ...WAITING, resumeRequestedAt: NOW },
      });

      expect(await redo("item-1", "run-1", INPUT)).toEqual({
        ok: false,
        reason: "conflict",
      });
    });

    test("writes nothing when the run was approved while it waited for the worktree", async () => {
      const { redo, written } = setUp({
        runAfterCheck: { ...WAITING, resumeRequestedAt: NOW },
      });

      await redo("item-1", "run-1", INPUT);

      expect(written).toEqual([]);
    });

    test("answers a conflict when the item was canceled while it waited for the worktree", async () => {
      const { redo } = setUp({ statusAfterCheck: "canceled" });

      expect(await redo("item-1", "run-1", INPUT)).toEqual({
        ok: false,
        reason: "conflict",
      });
    });

    test("answers a conflict when the repository did not write", async () => {
      const { redo } = setUp({ written: false });

      expect(await redo("item-1", "run-1", INPUT)).toEqual({
        ok: false,
        reason: "conflict",
      });
    });

    test("does not ask to start when the repository did not write", async () => {
      const { redo, started } = setUp({ written: false });

      await redo("item-1", "run-1", INPUT);

      expect(started.count).toBe(0);
    });

    test("takes the repository id as null when the run has none", async () => {
      const { repositoryId: _omitted, ...withoutId } = WAITING;
      const { redo, written } = setUp({ run: withoutId });

      await redo("item-1", "run-1", INPUT);

      expect(written[0]?.run.repositoryId).toBeNull();
    });
  },
);

describe("createRedoGateDocument in the pattern that has both documents", () => {
  const BOTH: Run = {
    ...waitingOf("requirements"),
    pattern: "requirements_design_first",
  };
  const reserved =
    DOCUMENT_LIMITS.requirements.reserveUsd + DOCUMENT_LIMITS.design.reserveUsd;

  test("answers unaffordable for the requirements when the money covers only one reserve", async () => {
    const { redo } = setUpFor("requirements", {
      run: BOTH,
      settings: { budgetUsd: reserved },
    });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "unaffordable",
    });
  });

  test("redoes the requirements when the money covers the reserves of both", async () => {
    const { redo } = setUpFor("requirements", {
      run: BOTH,
      settings: { budgetUsd: reserved + 0.1 },
    });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({ ok: true });
  });

  test("redoes the design with the reserve of the design alone, since it writes no requirements", async () => {
    const { redo } = setUpFor("design", {
      run: {
        ...waitingOf("design"),
        pattern: "requirements_design_first",
      },
      settings: { budgetUsd: DOCUMENT_LIMITS.design.reserveUsd + 0.1 },
    });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({ ok: true });
  });
});

describe("createRedoGateDocument of the requirements at the design gate", () => {
  const APPROVED: Recorded = {
    digest: DIGEST,
    approvedAt: AT,
    approvedDigest: DIGEST,
  };
  const AT_DESIGN_GATE: Run = {
    ...waitingOf("design"),
    pattern: "requirements_design_first",
  };
  const setUp = (options: Parameters<typeof setUpFor>[1] = {}) =>
    setUpFor("requirements", {
      run: AT_DESIGN_GATE,
      recorded: APPROVED,
      ...options,
    });

  test("redoes the requirements the person approved", async () => {
    const { redo } = setUp();

    expect(await redo("item-1", "run-1", INPUT)).toEqual({ ok: true });
  });

  test("writes the review reason of the design gate as the pause to end", async () => {
    const { redo, written } = setUp();

    await redo("item-1", "run-1", INPUT);

    expect(written[0]?.pauseReason).toBe("design_review");
  });

  test("writes the history of a redo of the requirements", async () => {
    const { redo, written } = setUp();

    await redo("item-1", "run-1", INPUT);

    expect(written[0]?.change.reason).toBe(GATE_DOCUMENTS.requirements.redone);
  });

  test("refuses requirements that no one approved yet", async () => {
    const { redo } = setUp({ recorded: RECORDED });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "conflict",
    });
  });

  test("redoes requirements that nobody approved when the factory chose the pattern, whose gates are combined", async () => {
    const { redo } = setUp({
      recorded: RECORDED,
      chooser: "factory",
    });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({ ok: true });
  });

  test("refuses requirements that nobody approved when a human chose the pattern", async () => {
    const { redo } = setUp({ recorded: RECORDED, chooser: "human" });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "conflict",
    });
  });

  test("refuses requirements that another digest names", async () => {
    const { redo } = setUp({
      recorded: { ...APPROVED, digest: "e".repeat(64) },
    });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "conflict",
    });
  });

  test("refuses a flow with no requirements", async () => {
    const { redo } = setUp({ recorded: null });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "conflict",
    });
  });

  test("refuses a pattern that writes no requirements", async () => {
    const { redo } = setUp({ run: waitingOf("design") });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "conflict",
    });
  });

  test("accepts a redo past the default when the limit was raised", async () => {
    const { redo } = setUp({
      redone: GATE_REDO_LIMITS.limit,
      settings: { gateRedoLimit: GATE_REDO_LIMITS.limit + 1 },
    });

    expect(await redo("item-1", "run-1", INPUT)).toMatchObject({ ok: true });
  });

  test("refuses a flow that reached the limit of redos of the requirements", async () => {
    const { redo } = setUp({ redone: GATE_REDO_LIMITS.limit });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "conflict",
    });
  });

  test("answers unaffordable when the money covers only one reserve", async () => {
    const { redo } = setUp({
      settings: {
        budgetUsd:
          DOCUMENT_LIMITS.requirements.reserveUsd +
          DOCUMENT_LIMITS.design.reserveUsd,
      },
    });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "unaffordable",
    });
  });

  test("answers worktree missing when the worktree is gone", async () => {
    const { redo } = setUp({ worktree: false });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "worktree_missing",
    });
  });

  test("answers a conflict when the run was approved while it waited for the worktree", async () => {
    const { redo } = setUp({
      runAfterCheck: { ...AT_DESIGN_GATE, resumeRequestedAt: NOW },
    });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "conflict",
    });
  });
});

describe("createRedoGateDocument of the design after the requirements were redone", () => {
  const AT_DESIGN_GATE: Run = {
    ...waitingOf("design"),
    pattern: "requirements_design_first",
  };

  test("does not count the redos asked for the earlier requirements", async () => {
    const { redo } = setUpFor("design", {
      run: AT_DESIGN_GATE,
      requirementsAttempt: 5,
      designRedoAttempts: [3, 4],
    });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({ ok: true });
  });

  test("lets the design be redone after the requirements were rewritten twice, whatever the earlier versions used", async () => {
    const { redo } = setUpFor("design", {
      run: AT_DESIGN_GATE,
      requirementsAttempt: 6,
      designRedoAttempts: [1, 2, 4, 5],
    });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({ ok: true });
  });

  test("counts the redos asked for the current requirements", async () => {
    const { redo } = setUp();

    expect(await redo("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "conflict",
    });

    function setUp() {
      return setUpFor("design", {
        run: AT_DESIGN_GATE,
        requirementsAttempt: 3,
        designRedoAttempts: [4, 5],
      });
    }
  });

  test("refuses to redo the design at the gate of the requirements", async () => {
    const { redo } = setUpFor("design", {
      run: {
        ...waitingOf("requirements"),
        pattern: "requirements_design_first",
      },
    });

    expect(await redo("item-1", "run-1", INPUT)).toEqual({
      ok: false,
      reason: "conflict",
    });
  });
});
