import { describe, expect, test } from "bun:test";

import type { Run } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import { createUncancelWorkItem } from "@/server/application/uncancel-work-item";
import type { MockupRevision } from "@/server/domain/mockup-revision";
import type { RunPhase, RunResult } from "@/server/domain/run";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";

const NOW = new Date("2026-12-04T09:00:00.000Z");

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "canceled",
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

const RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-12",
  startedAt: NOW,
  startSha: "a".repeat(40),
  phase: "implementing",
  fixCount: 0,
  result: "canceled",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: NOW,
  activeMs: 0,
  costUsd: 0,
  sessionId: "session-1",
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: null,
  pausedAt: NOW,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: null,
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

type Options = {
  /** null なら、タスクはない。 */
  status?: WorkItemStatus | null;
  /** null なら、実行はない。 */
  runResult?: RunResult | null;
  /** あれば、最新の実行より新しい、修正の実行の結果。 */
  revisionResult?: RunResult;
  phase?: RunPhase;
  startSha?: string | null;
  /** 実行の worktree が残っているか。 */
  worktree?: boolean;
  /** 状態を移せなかった(読み直す間に状態が変わったか、片付けが予定を取り出していた)。 */
  moved?: boolean;
  /** 状態の履歴の最後の行の、移る前の状態。履歴がなければ undefined。 */
  lastFrom?: WorkItemStatus;
  /** 状態の履歴の最後の行の理由。省くと `cancel`。 */
  lastReason?: StatusChangeReason;
  /** あれば、最新の実行の、作業のフォルダを持つ実行。 */
  continuesRunId?: string;
  /** 最新の実行が、設計のやり直しで足された実行か。省くと、ふつうの実行。 */
  redo?: boolean;
  /** 最新の実行が、要件のやり直しで足された実行か。省くと、ふつうの実行。 */
  redoRequirements?: boolean;
  /** 最新の実行の、画面のモックアップの直し。 */
  revisions?: readonly MockupRevision[];
  /** 最新の実行が、設計を書き終えているか。省くと、書いていない。 */
  designed?: boolean;
  /** 最新の実行が、要件を書き終えているか。省くと、書いていない。 */
  requirementsWritten?: boolean;
  /** 最新の実行の ID。省くと `run-1`。 */
  runId?: string;
  /** 作業のフォルダを確かめて待つ間に、タスクが動いて中止に戻ったあとの様子。上の欄を上書きする。 */
  afterWait?: Omit<Options, "afterWait">;
};

// 偽の ports で中止の取り消しを組み立て、書き込みを記録する。
function setUp(initial: Options = {}) {
  // 作業のフォルダを確かめた後は、`afterWait` を重ねた様子に変わる。
  let options = initial;
  const changes: [WorkItemStatus, WorkItemStatus, StatusChange][] = [];
  const uncancel = createUncancelWorkItem({
    workItems: {
      findById: () =>
        options.status === null
          ? undefined
          : { ...ITEM, status: options.status ?? "canceled" },
      setStatus: (_id, from, to, change) => {
        changes.push([from, to, change]);
        return options.moved !== true;
      },
      lastStatusChange: () =>
        options.lastFrom === undefined
          ? undefined
          : {
              from: options.lastFrom,
              to: "canceled",
              entry: null,
              reason: options.lastReason ?? "cancel",
              runId: options.runId ?? "run-1",
            },
    },
    runs: {
      listByWorkItem: () => [
        ...(options.revisionResult === undefined
          ? []
          : [
              {
                ...RUN,
                id: "run-2",
                originRunId: "run-1",
                result: options.revisionResult,
              },
            ]),
        ...(options.runResult === null
          ? []
          : [
              {
                ...RUN,
                id: options.runId ?? RUN.id,
                result: options.runResult ?? "canceled",
                continuesRunId: options.continuesRunId ?? null,
                phase: options.phase ?? RUN.phase,
                startSha:
                  options.startSha === undefined
                    ? RUN.startSha
                    : options.startSha,
              },
            ]),
      ],
    },
    runDesigns: {
      findByRun: () =>
        options.designed === true
          ? {
              runId: "run-1",
              summary: "S",
              approach: "A",
              files: [],
              openQuestions: [],
              digest: "d".repeat(64),
              costUsd: 0,
              activeMs: 0,
              createdAt: NOW,
              approvedAt: null,
              approvedDigest: null,
              approvedEntry: null,
            }
          : undefined,
    },
    runRequirements: {
      findByRun: () =>
        options.requirementsWritten === true
          ? {
              runId: "run-1",
              summary: "S",
              acceptanceCriteria: ["C"],
              constraints: [],
              outOfScope: [],
              openQuestions: [],
              digest: "d".repeat(64),
              costUsd: 0,
              activeMs: 0,
              createdAt: NOW,
              approvedAt: null,
              approvedDigest: null,
              approvedEntry: null,
            }
          : undefined,
    },
    requirementsRedos: {
      findByRun: () =>
        options.redoRequirements === true
          ? {
              runId: "run-1",
              previousRunId: "run-0",
              note: "Include the empty state",
              entry: null,
              createdAt: NOW,
            }
          : undefined,
    },
    designRedos: {
      findByRun: () =>
        options.redo === true
          ? {
              runId: "run-1",
              previousRunId: "run-0",
              note: "Keep the API",
              entry: null,
              createdAt: NOW,
            }
          : undefined,
    },
    mockupRevisions: { listByRun: () => options.revisions ?? [] },
    git: {
      hasWorktree: async (path) => {
        const found =
          path === `/data/runs/${options.continuesRunId ?? "run-1"}/worktree` &&
          options.worktree !== false;
        options = { ...initial, ...initial.afterWait };
        return found;
      },
    },
    dirs: { runs: "/data/runs" },
    clock: { now: () => NOW },
  });
  return { uncancel, changes };
}

describe("createUncancelWorkItem", () => {
  test("does not turn an item canceled by closing the pull request into a failed one because of a failed revision run", async () => {
    const { uncancel, changes } = setUp({
      runResult: "succeeded",
      revisionResult: "failed",
    });

    expect([await uncancel("item-1"), changes]).toEqual([
      { ok: false, reason: "not_undoable" },
      [],
    ]);
  });

  test("does not undo the cancel that the preparation made for a closed pull request, since it would only repeat", async () => {
    const { uncancel, changes } = setUp({
      runResult: "canceled",
      lastFrom: "running",
      lastReason: "pr_closed",
      worktree: true,
    });

    expect([await uncancel("item-1"), changes]).toEqual([
      { ok: false, reason: "not_undoable" },
      [],
    ]);
  });

  test("does not undo the cancel that the preparation made for a pull request that a newer item reviews", async () => {
    const { uncancel, changes } = setUp({
      runResult: "canceled",
      lastFrom: "running",
      lastReason: "pr_taken",
      worktree: true,
    });

    expect([await uncancel("item-1"), changes]).toEqual([
      { ok: false, reason: "not_undoable" },
      [],
    ]);
  });

  test("pauses the item and the run again and forgets the cleanup in one human change", async () => {
    const { uncancel, changes } = setUp();

    await uncancel("item-1");

    expect(changes).toEqual([
      [
        "canceled",
        "paused",
        {
          at: NOW,
          actor: "human",
          reason: "undo_cancel",
          runId: "run-1",
          run: {
            result: "paused",
            finishedAt: null,
            pauseReason: "user",
          },
          cleanup: { kind: "forget", runId: "run-1" },
        },
      ],
    ]);
  });

  describe("a run that redoes requirements", () => {
    test("waits to start again, without a press of resume, when it was canceled before it started", async () => {
      const { uncancel, changes } = setUp({
        redoRequirements: true,
        lastFrom: "paused",
      });

      await uncancel("item-1");

      expect(changes[0]?.[2].run).toEqual({
        result: "paused",
        finishedAt: null,
        pauseReason: "requirements_redo",
        resumeRequestedAt: NOW,
      });
    });

    test("is paused by the user when its requirements were already written", async () => {
      const { uncancel, changes } = setUp({
        redoRequirements: true,
        lastFrom: "paused",
        requirementsWritten: true,
      });

      await uncancel("item-1");

      expect(changes[0]?.[2].run?.pauseReason).toBe("user");
    });

    test("is paused by the user when it was canceled while it ran", async () => {
      const { uncancel, changes } = setUp({
        redoRequirements: true,
        lastFrom: "running",
      });

      await uncancel("item-1");

      expect(changes[0]?.[2].run?.pauseReason).toBe("user");
    });
  });

  describe("a run that redoes a design", () => {
    test("waits to start again, without a press of resume, when it was canceled before it started", async () => {
      const { uncancel, changes } = setUp({ redo: true, lastFrom: "paused" });

      await uncancel("item-1");

      expect(changes[0]?.[2].run).toEqual({
        result: "paused",
        finishedAt: null,
        pauseReason: "design_redo",
        resumeRequestedAt: NOW,
      });
    });

    test("is paused by the user when its design was already written", async () => {
      const { uncancel, changes } = setUp({
        redo: true,
        lastFrom: "paused",
        designed: true,
      });

      await uncancel("item-1");

      expect(changes[0]?.[2].run?.pauseReason).toBe("user");
    });

    test("is paused by the user when it was canceled while it ran", async () => {
      const { uncancel, changes } = setUp({ redo: true, lastFrom: "running" });

      await uncancel("item-1");

      expect(changes[0]?.[2].run).toEqual({
        result: "paused",
        finishedAt: null,
        pauseReason: "user",
      });
    });
  });

  describe("a run whose mockup a person asked to revise", () => {
    const revision = (over: Partial<MockupRevision> = {}): MockupRevision => ({
      runId: "run-1",
      number: 1,
      note: "Move the box.",
      entry: null,
      places: [],
      requestedAt: NOW,
      result: null,
      costUsd: 0,
      activeMs: 0,
      finishedAt: null,
      ...over,
    });

    test("waits to be revised again, without a press of resume, when it was canceled before the revision started", async () => {
      const { uncancel, changes } = setUp({
        revisions: [revision()],
        lastFrom: "paused",
      });

      await uncancel("item-1");

      expect(changes[0]?.[2].run).toEqual({
        result: "paused",
        finishedAt: null,
        pauseReason: "mockup_redo",
        resumeRequestedAt: NOW,
      });
    });

    test.each<[string, MockupRevision]>([
      [
        "it was stopped after the revision started",
        revision({ requestedAt: new Date(NOW.getTime() - 1) }),
      ],
      [
        "the revision was finished",
        revision({
          result: { outcome: "failed", reason: "no_mockup" },
          finishedAt: NOW,
        }),
      ],
    ])("is paused by the user when %s", async (_name, one) => {
      const { uncancel, changes } = setUp({
        revisions: [one],
        lastFrom: "paused",
      });

      await uncancel("item-1");

      expect(changes[0]?.[2].run).toEqual({
        result: "paused",
        finishedAt: null,
        pauseReason: "user",
      });
    });
  });

  test("moves a canceled failed item back to failed", async () => {
    const { uncancel, changes } = setUp({ runResult: "failed" });

    await uncancel("item-1");

    expect(changes).toEqual([
      [
        "canceled",
        "failed",
        { at: NOW, actor: "human", reason: "undo_cancel", runId: "run-1" },
      ],
    ]);
  });

  test("moves an item canceled while it waited for its children back to waiting for them, without its worktree", async () => {
    const { uncancel, changes } = setUp({
      runResult: "succeeded",
      lastFrom: "awaiting_children",
      worktree: false,
    });

    await uncancel("item-1");

    expect(changes).toEqual([
      [
        "canceled",
        "awaiting_children",
        { at: NOW, actor: "human", reason: "undo_cancel", runId: "run-1" },
      ],
    ]);
  });

  describe("an item canceled while it waited for input", () => {
    const WAITING = {
      runResult: "failed",
      lastFrom: "awaiting_input",
    } as const;

    test("moves the item back to waiting for input and forgets the cleanup in one human change", async () => {
      const { uncancel, changes } = setUp(WAITING);

      await uncancel("item-1");

      expect(changes).toEqual([
        [
          "canceled",
          "awaiting_input",
          {
            at: NOW,
            actor: "human",
            reason: "undo_cancel",
            runId: "run-1",
            cleanup: { kind: "forget", runId: "run-1" },
          },
        ],
      ]);
    });

    test("looks for the worktree and forgets the cleanup by the run at the root of the chain", async () => {
      const { uncancel, changes } = setUp({
        ...WAITING,
        continuesRunId: "run-0",
      });

      await uncancel("item-1");

      expect(changes[0]?.[2].cleanup).toEqual({
        kind: "forget",
        runId: "run-0",
      });
    });

    test("succeeds", async () => {
      expect(await setUp(WAITING).uncancel("item-1")).toEqual({ ok: true });
    });

    test.each<[string, Options]>([
      ["a worktree that is gone", { ...WAITING, worktree: false }],
      ["a cleanup that was already taken", { ...WAITING, moved: true }],
    ])("refuses to undo (%s)", async (_case, options) => {
      expect(await setUp(options).uncancel("item-1")).toEqual({
        ok: false,
        reason: "not_undoable",
      });
    });

    test("writes nothing when the worktree is gone", async () => {
      const { uncancel, changes } = setUp({ ...WAITING, worktree: false });

      await uncancel("item-1");

      expect(changes).toEqual([]);
    });
  });

  test("moves a canceled failed item back to failed even if its history is from a failure", async () => {
    const { uncancel, changes } = setUp({
      runResult: "failed",
      lastFrom: "failed",
    });

    await uncancel("item-1");

    expect(changes[0]?.[1]).toBe("failed");
  });

  test("pauses the item canceled in the middle of a continuation run, on the worktree of the root", async () => {
    const { uncancel, changes } = setUp({ continuesRunId: "run-0" });

    await uncancel("item-1");

    expect([changes[0]?.[1], changes[0]?.[2].cleanup]).toEqual([
      "paused",
      { kind: "forget", runId: "run-0" },
    ]);
  });

  test("moves a canceled failed item back without its worktree", async () => {
    const { uncancel } = setUp({ runResult: "failed", worktree: false });

    expect(await uncancel("item-1")).toEqual({ ok: true });
  });

  test.each<[string, Options]>([
    ["stopped while preparing", { phase: "preparing" }],
    ["stopped before the first commit was known", { startSha: null }],
  ])(
    "undoes a cancel without a worktree when the resume prepares again (%s)",
    async (_case, options) => {
      const { uncancel } = setUp({ ...options, worktree: false });

      expect(await uncancel("item-1")).toEqual({ ok: true });
    },
  );

  test("succeeds", async () => {
    expect(await setUp().uncancel("item-1")).toEqual({ ok: true });
  });

  test("answers not found for a missing item", async () => {
    expect(await setUp({ status: null }).uncancel("item-1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("keeps the item canceled when its worktree is gone", async () => {
    const { uncancel, changes } = setUp({ worktree: false });

    await uncancel("item-1");

    expect(changes).toEqual([]);
  });

  test.each<[string, Options]>([
    ["an item that is not canceled", { status: "done" }],
    ["no run", { runResult: null }],
    [
      "an item canceled by closing its pull request",
      { runResult: "succeeded", lastFrom: "in_review" },
    ],
    [
      "an item canceled while it waited for its children that moved meanwhile",
      { runResult: "succeeded", lastFrom: "awaiting_children", moved: true },
    ],
    ["a worktree that is gone", { worktree: false }],
    [
      "a workspace already taken by the cleanup, or an item that moved",
      { moved: true },
    ],
    [
      "a canceled failed item that moved meanwhile",
      { runResult: "failed", moved: true },
    ],
  ])("refuses to undo (%s)", async (_case, options) => {
    expect(await setUp(options).uncancel("item-1")).toEqual({
      ok: false,
      reason: "not_undoable",
    });
  });

  // 作業のフォルダを確かめて待つ間に、タスクが動いて、また中止に戻ったとき。
  // タスクは中止のままなので、状態の守りは通る。確かめる前に読んだ実行と履歴では、書かない。
  describe.each<[string, Options]>([
    [
      "an undo that chose to go back to awaiting input while a continuation run started and was canceled",
      {
        runResult: "failed",
        lastFrom: "awaiting_input",
        afterWait: {
          runResult: "canceled",
          runId: "run-3",
          lastFrom: "paused",
        },
      },
    ],
    [
      "an undo that chose to pause the run while another run failed and the item was canceled again",
      {
        lastFrom: "paused",
        afterWait: { runResult: "failed", runId: "run-2", lastFrom: "failed" },
      },
    ],
    [
      "an undo whose latest run is the same but whose history changed",
      {
        lastFrom: "paused",
        afterWait: { lastFrom: "failed" },
      },
    ],
    [
      "an undo whose latest run is another continuation run of the same worktree",
      {
        lastFrom: "paused",
        continuesRunId: "run-0",
        afterWait: { runId: "run-3" },
      },
    ],
    [
      "an undo that chose awaiting input while the same run is canceled instead of failed",
      {
        runResult: "failed",
        lastFrom: "awaiting_input",
        afterWait: { runResult: "canceled" },
      },
    ],
    [
      "an undo that chose awaiting input while the history now says the item was canceled from failure",
      {
        runResult: "failed",
        lastFrom: "awaiting_input",
        afterWait: { lastFrom: "failed" },
      },
    ],
    [
      "an undo whose run turned into one that needs no worktree",
      {
        lastFrom: "paused",
        afterWait: { startSha: null },
      },
    ],
    [
      "an undo whose run turned into one added by a redo",
      {
        lastFrom: "paused",
        afterWait: { redo: true },
      },
    ],
  ])(
    "when the item moved and was canceled again meanwhile (%s)",
    (_case, options) => {
      test("refuses to undo", async () => {
        expect(await setUp(options).uncancel("item-1")).toEqual({
          ok: false,
          reason: "not_undoable",
        });
      });

      test("writes nothing", async () => {
        const { uncancel, changes } = setUp(options);

        await uncancel("item-1");

        expect(changes).toEqual([]);
      });
    },
  );

  test("undoes with the state read again after the worktree check when nothing changed", async () => {
    const { uncancel, changes } = setUp({
      lastFrom: "paused",
      afterWait: { lastFrom: "paused" },
    });

    await uncancel("item-1");

    expect(changes.map(([, to]) => to)).toEqual(["paused"]);
  });
});
