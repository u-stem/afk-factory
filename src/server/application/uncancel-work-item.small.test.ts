import { describe, expect, test } from "bun:test";

import type { Run } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import { createUncancelWorkItem } from "@/server/application/uncancel-work-item";
import type { RunPhase, RunResult } from "@/server/domain/run";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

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
  closeReason: null,
  humanCommitCount: null,
  originRunId: null,
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  report: null,
  reportUnreadable: false,
  targetSha: null,
  conflictHeadSha: null,
};

type Options = {
  /** null なら、作業項目はない。 */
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
};

// 偽の ports で中止の取り消しを組み立て、書き込みを記録する。
function setUp(options: Options = {}) {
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
                result: options.runResult ?? "canceled",
                phase: options.phase ?? RUN.phase,
                startSha:
                  options.startSha === undefined
                    ? RUN.startSha
                    : options.startSha,
              },
            ]),
      ],
    },
    git: {
      hasWorktree: async (path) =>
        path === "/data/runs/run-1/worktree" && options.worktree !== false,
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
      { runResult: "succeeded" },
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
});
