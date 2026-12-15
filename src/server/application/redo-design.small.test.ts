import { describe, expect, test } from "bun:test";

import type { Run } from "@/server/application/ports/run-repository";
import type {
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import type { RedoDesign } from "@/server/application/redo-design";
import { createRedoDesign } from "@/server/application/redo-design";
import {
  DESIGN_LIMITS,
  DESIGN_REDO_LIMITS,
  type RunDesign,
} from "@/server/domain/design";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const AT = new Date("2026-12-06T09:00:00.000Z");
const NOW = new Date("2026-12-06T09:10:00.000Z");
const DIGEST = "d".repeat(64);

const WAITING: Run = {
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
  closeReason: null,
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
  risk: null,
  targetSha: null,
  conflictHeadSha: null,
};

const DESIGN: RunDesign = {
  runId: "run-1",
  summary: "Add a search box",
  approach: "Filter the posts by title.",
  files: ["src/list.ts"],
  openQuestions: [],
  digest: DIGEST,
  costUsd: 0.5,
  activeMs: 4000,
  createdAt: AT,
  approvedAt: null,
  approvedDigest: null,
};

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

type Redo = Parameters<WorkItemRepository["redoDesign"]>[0];

function setUp(
  options: {
    readonly run?: Run;
    readonly status?: WorkItemStatus | null;
    readonly design?: RunDesign | null;
    readonly redone?: number;
    readonly settings?: Partial<FactorySettings>;
    readonly worktree?: boolean;
    readonly written?: boolean;
    // 作業のフォルダを確かめて待つ間に、ほかの要求が書き換えた後の値。
    readonly runAfterCheck?: Run;
    readonly statusAfterCheck?: WorkItemStatus;
    readonly designAfterCheck?: RunDesign | null;
  } = {},
) {
  const written: Redo[] = [];
  const worktrees: string[] = [];
  const started = { count: 0 };
  const state = {
    status: options.status === undefined ? "paused" : options.status,
    run: options.run ?? WAITING,
    design: options.design === undefined ? DESIGN : options.design,
  };
  const redo: RedoDesign = createRedoDesign({
    workItems: {
      findById: () =>
        state.status === null ? undefined : { ...ITEM, status: state.status },
      redoDesign: (input) => {
        written.push(input);
        return options.written ?? true;
      },
    },
    runs: { findById: () => state.run, countByWorkItem: () => 1 },
    runDesigns: { findByRun: () => state.design ?? undefined },
    designRedos: { countInFlow: () => options.redone ?? 0 },
    settings: {
      get: () => ({ ...DEFAULT_FACTORY_SETTINGS, ...options.settings }),
    },
    git: {
      hasWorktree: async (path) => {
        worktrees.push(path);
        state.run = options.runAfterCheck ?? state.run;
        state.status = options.statusAfterCheck ?? state.status;
        state.design =
          options.designAfterCheck === undefined
            ? state.design
            : options.designAfterCheck;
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
  return { redo, written, worktrees, started };
}

const INPUT = { digest: DIGEST, note: "  keep the API as it is\n" };

describe("createRedoDesign", () => {
  test("adds a run that redoes the design, next to the stopped run", async () => {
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
      pattern: "design_first",
      continuesRunId: "run-1",
      startSha: "a".repeat(40),
      defaultBranch: "main",
    });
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
      reason: "design_redone",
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

  test("refuses a note over the limit", async () => {
    const { redo } = setUp();
    const note = "a".repeat(DESIGN_REDO_LIMITS.noteMaxLength + 1);

    expect(await redo("item-1", "run-1", { digest: DIGEST, note })).toEqual({
      ok: false,
      reason: "invalid",
      errors: [
        {
          field: "note",
          code: "too_long",
          max: DESIGN_REDO_LIMITS.noteMaxLength,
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
    ["a run that has no start commit", { run: { ...WAITING, startSha: null } }],
    ["a run without a design", { design: null }],
    [
      "a design that another digest names",
      { design: { ...DESIGN, digest: "e".repeat(64) } },
    ],
    [
      "a design that a person approved",
      { design: { ...DESIGN, approvedAt: AT, approvedDigest: DIGEST } },
    ],
    [
      "a flow that reached the limit of redos",
      { redone: DESIGN_REDO_LIMITS.limit },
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
    ["the money", { budgetUsd: DESIGN_LIMITS.reserveUsd }],
    ["the time", { timeLimitMinutes: DESIGN_LIMITS.reserveMs / 60_000 }],
  ])(
    "answers design unaffordable when the limit of %s is below the reserve",
    async (_case, settings) => {
      const { redo } = setUp({ settings });

      expect(await redo("item-1", "run-1", INPUT)).toEqual({
        ok: false,
        reason: "design_unaffordable",
      });
    },
  );

  test("leaves the run at the gate untouched when the design is not affordable", async () => {
    const { redo, written } = setUp({
      settings: { budgetUsd: DESIGN_LIMITS.reserveUsd },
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

  test("takes the pattern as null when the run has none", async () => {
    const { pattern: _omitted, ...withoutPattern } = WAITING;
    const { redo, written } = setUp({ run: withoutPattern });

    await redo("item-1", "run-1", INPUT);

    expect(written[0]?.run.pattern).toBeNull();
  });
});
