import { describe, expect, test } from "bun:test";

import { createCancelWorkItem } from "@/server/application/cancel-work-item";
import type { Run } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { RunResult } from "@/server/domain/run";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-04T09:00:00.000Z");
const PAUSED_AT = new Date("2026-12-04T08:00:00.000Z");
const RESETS_AT = new Date("2026-12-04T10:00:00.000Z");

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "running",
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
  startedAt: PAUSED_AT,
  startSha: "a".repeat(40),
  phase: "implementing",
  fixCount: 0,
  result: "running",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: "session-1",
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: null,
  pausedAt: null,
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
  /** 結果の確認と回答を任せているか。省くと、任せていない。 */
  readonly answering?: boolean;
  /** null なら、タスクはない。 */
  status?: WorkItemStatus | null;
  /** null なら、実行はない。 */
  run?: Partial<Run> | null;
  canStop?: boolean;
  /** 読んでから書くまでの間に、状態が変わっていた。 */
  moved?: boolean;
};

// 偽の ports で中止を組み立て、書き込みと止めた実行を記録する。
function setUp(options: Options = {}) {
  const finishes: [WorkItemStatus, WorkItemStatus, StatusChange][] = [];
  const returns: [WorkItemStatus, WorkItemStatus, StatusChange][] = [];
  const stopped: string[] = [];
  const cancel = createCancelWorkItem({
    resultAnswersDelegated: () => options.answering ?? false,
    workItems: {
      findById: () =>
        options.status === null
          ? undefined
          : { ...ITEM, status: options.status ?? "running" },
      finish: (_id, from, to, change) => {
        finishes.push([from, to, change]);
        return options.moved !== true;
      },
      setStatus: (_id, from, to, change) => {
        returns.push([from, to, change]);
        return options.moved !== true;
      },
    },
    runs: {
      listByWorkItem: () =>
        options.run === null ? [] : [{ ...RUN, ...options.run }],
    },
    control: {
      canStop: () => options.canStop ?? true,
      stop: (id) => {
        stopped.push(id);
      },
    },
    clock: { now: () => NOW },
  });
  return {
    cancel: (id: string) => cancel(id, "human"),
    cancelFrom: cancel,
    finishes,
    returns,
    stopped,
  };
}

describe("createCancelWorkItem", () => {
  test.each([
    ["running", "running"],
    ["paused", "paused"],
  ] satisfies [WorkItemStatus, RunResult][])(
    "cancels a %s item, its run and the later cleanup in one human change",
    (status, result) => {
      const { cancel, finishes } = setUp({ status, run: { result } });

      cancel("item-1");

      expect(finishes).toEqual([
        [
          status,
          "canceled",
          {
            at: NOW,
            actor: "human",
            reason: "cancel",
            runId: "run-1",
            withdrawRequests: true,
            run: {
              result: "canceled",
              finishedAt: NOW,
              pausedAt: NOW,
              pauseReason: null,
              resumeRequestedAt: null,
            },
            cleanup: {
              kind: "schedule",
              cleanup: {
                runId: "run-1",
                repository: "acme/web",
                branch: "feature/afk-12",
                removeRunFolder: false,
                dueAtMs: NOW.getTime(),
                afterCancel: true,
              },
            },
          },
        ],
      ]);
    },
  );

  test("keeps the pause time of a paused run", () => {
    const { cancel, finishes } = setUp({
      status: "paused",
      run: { result: "paused", pauseReason: "user", pausedAt: PAUSED_AT },
    });

    cancel("item-1");

    expect(finishes[0]?.[2].run?.pausedAt).toBe(PAUSED_AT);
  });

  test("keeps the reset time of a usage-limit pause for the start gate", () => {
    const { cancel, finishes } = setUp({
      status: "paused",
      run: {
        result: "paused",
        pauseReason: "usage_limit",
        pausedAt: PAUSED_AT,
        resumeAt: RESETS_AT,
      },
    });

    cancel("item-1");

    expect(finishes[0]?.[2].run).not.toHaveProperty("resumeAt");
  });

  test("cancels a failed item without touching its run", () => {
    const { cancel, finishes } = setUp({
      status: "failed",
      run: { result: "failed", failureKind: "checks_failed" },
    });

    cancel("item-1");

    expect(finishes).toEqual([
      [
        "failed",
        "canceled",
        {
          at: NOW,
          actor: "human",
          reason: "cancel",
          runId: "run-1",
          withdrawRequests: true,
        },
      ],
    ]);
  });

  test("cancels a parent that waits for its children, without touching its run", () => {
    const { cancel, finishes } = setUp({
      status: "awaiting_children",
      run: { result: "succeeded" },
    });

    cancel("item-1");

    expect(finishes).toEqual([
      [
        "awaiting_children",
        "canceled",
        {
          at: NOW,
          actor: "human",
          reason: "cancel",
          runId: "run-1",
          withdrawRequests: true,
        },
      ],
    ]);
  });

  describe("an item that waits for input", () => {
    const FAILED_RUN = {
      result: "failed",
      failureKind: "checks_failed",
    } as const;

    test("cancels the item and schedules the cleanup by the run that owns the worktree, in one human change", () => {
      const { cancel, finishes } = setUp({
        status: "awaiting_input",
        run: FAILED_RUN,
      });

      cancel("item-1");

      expect(finishes).toEqual([
        [
          "awaiting_input",
          "canceled",
          {
            at: NOW,
            actor: "human",
            reason: "cancel",
            runId: "run-1",
            withdrawRequests: true,
            inputRequests: "unanswer",
            cleanup: {
              kind: "schedule",
              cleanup: {
                runId: "run-1",
                repository: "acme/web",
                branch: "feature/afk-12",
                removeRunFolder: false,
                dueAtMs: NOW.getTime(),
                afterCancel: true,
              },
            },
          },
        ],
      ]);
    });

    test("does not change the run that stopped", () => {
      const { cancel, finishes } = setUp({
        status: "awaiting_input",
        run: FAILED_RUN,
      });

      cancel("item-1");

      expect(finishes[0]?.[2]).not.toHaveProperty("run");
    });

    test("schedules the cleanup by the run at the root when the run that stopped continued an earlier one", () => {
      const { cancel, finishes } = setUp({
        status: "awaiting_input",
        run: { ...FAILED_RUN, continuesRunId: "run-0" },
      });

      cancel("item-1");

      expect(finishes[0]?.[2].cleanup).toMatchObject({
        cleanup: { runId: "run-0" },
      });
    });

    test("succeeds", () => {
      expect(
        setUp({ status: "awaiting_input", run: FAILED_RUN }).cancel("item-1"),
      ).toEqual({ ok: true });
    });

    test("refuses the MCP entry", () => {
      const { cancelFrom, finishes } = setUp({
        status: "awaiting_input",
        run: FAILED_RUN,
      });

      expect([cancelFrom("item-1", "mcp"), finishes]).toEqual([
        { ok: false, reason: "not_cancelable" },
        [],
      ]);
    });

    test("lets the MCP entry cancel it while the answers are delegated", () => {
      const { cancelFrom } = setUp({
        status: "awaiting_input",
        run: FAILED_RUN,
        answering: true,
      });

      expect(cancelFrom("item-1", "mcp")).toEqual({ ok: true });
    });

    test("lets the MCP entry cancel an item that does not wait for input", () => {
      expect(setUp().cancelFrom("item-1", "mcp")).toEqual({ ok: true });
    });

    test("refuses an item whose run did not fail", () => {
      expect(setUp({ status: "awaiting_input" }).cancel("item-1")).toEqual({
        ok: false,
        reason: "not_cancelable",
      });
    });
  });

  test("schedules the cleanup of a running continuation run by the run at the root", () => {
    const { cancel, finishes } = setUp({ run: { continuesRunId: "run-0" } });

    cancel("item-1");

    expect(finishes[0]?.[2].cleanup).toMatchObject({
      cleanup: { runId: "run-0" },
    });
  });

  describe("a revision run", () => {
    const REVISION = { originRunId: "run-0", baseSha: "b".repeat(40) };

    test.each([
      ["running", "running"],
      ["paused", "paused"],
    ] satisfies [WorkItemStatus, RunResult][])(
      "cancels the run of a %s item and returns the item to review in one human change",
      (status, result) => {
        const { cancel, returns } = setUp({
          status,
          run: { ...REVISION, result },
        });

        cancel("item-1");

        expect(returns).toEqual([
          [
            status,
            "in_review",
            {
              at: NOW,
              actor: "human",
              reason: "cancel",
              runId: "run-1",
              run: {
                result: "canceled",
                finishedAt: NOW,
                pauseReason: null,
                pausedAt: null,
                resumeAt: null,
                resumeRequestedAt: null,
              },
            },
          ],
        ]);
      },
    );

    test.each(["awaiting_input", "failed"] satisfies WorkItemStatus[])(
      "refuses a %s item and writes nothing",
      (status) => {
        const { cancel, returns, finishes } = setUp({
          status,
          run: { ...REVISION, result: "failed" },
        });

        expect([cancel("item-1"), returns, finishes]).toEqual([
          { ok: false, reason: "not_cancelable" },
          [],
          [],
        ]);
      },
    );

    test("does not cancel the item or schedule a cleanup", () => {
      const { cancel, finishes } = setUp({ run: REVISION });

      cancel("item-1");

      expect(finishes).toEqual([]);
    });

    test("stops the flow of the run", () => {
      const { cancel, stopped } = setUp({ run: REVISION });

      cancel("item-1");

      expect(stopped).toEqual(["run-1"]);
    });

    test("leaves the flow running when the item moved meanwhile", () => {
      const { cancel, stopped } = setUp({ run: REVISION, moved: true });

      cancel("item-1");

      expect(stopped).toEqual([]);
    });

    test("refuses to cancel a run inside the critical section", () => {
      expect(setUp({ run: REVISION, canStop: false }).cancel("item-1")).toEqual(
        { ok: false, reason: "not_cancelable" },
      );
    });
  });

  test("stops the flow of the run", () => {
    const { cancel, stopped } = setUp();

    cancel("item-1");

    expect(stopped).toEqual(["run-1"]);
  });

  test("leaves the flow running when the item moved meanwhile", () => {
    const { cancel, stopped } = setUp({ moved: true });

    cancel("item-1");

    expect(stopped).toEqual([]);
  });

  test("succeeds", () => {
    expect(setUp().cancel("item-1")).toEqual({ ok: true });
  });

  test("answers not found for a missing item", () => {
    expect(setUp({ status: null }).cancel("item-1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each<[string, Options]>([
    ["an item in review", { status: "in_review" }],
    ["no run", { run: null }],
    ["a paused run of a running item", { run: { result: "paused" } }],
    ["a running run of a paused item", { status: "paused" }],
    ["a failed item whose run did not fail", { status: "failed" }],
    ["a run inside the critical section", { canStop: false }],
    ["an item that moved meanwhile", { moved: true }],
  ])("refuses to cancel (%s)", (_case, options) => {
    expect(setUp(options).cancel("item-1")).toEqual({
      ok: false,
      reason: "not_cancelable",
    });
  });
});
