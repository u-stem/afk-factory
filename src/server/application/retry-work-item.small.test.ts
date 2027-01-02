import { describe, expect, test } from "bun:test";

import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";
import type { Run } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import { createRetryWorkItem } from "@/server/application/retry-work-item";
import type {
  WorkItem,
  WorkItemSource,
  WorkItemStatus,
} from "@/server/domain/work-item";

const NOW = new Date("2026-12-03T09:00:00.000Z");

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "failed",
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

function run(id: string, branch: string): Run {
  return {
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId: "item-1",
    attempt: 1,
    repository: "acme/web",
    branch,
    startedAt: NOW,
    startSha: "a".repeat(40),
    phase: "implementing",
    fixCount: 0,
    result: "failed",
    failureKind: "agent_error",
    failureDetail: null,
    failedCheck: null,
    finishedAt: NOW,
    activeMs: 0,
    costUsd: 0,
    sessionId: null,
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
}

type Options = {
  /** null なら、タスクはない。 */
  status?: WorkItemStatus | null;
  /** タスクの追加元。既定は画面。 */
  source?: WorkItemSource;
  runs?: readonly Run[];
  moved?: boolean;
  /** タスクの実行の流れが、止めた後もまだ動いている。 */
  active?: boolean;
  /** worktree を消すと投げる例外。 */
  removeError?: Error;
  /** タスクに開いた止まりがあるか。既定は、入力待ちと中止のタスクにだけある。 */
  openStop?: boolean;
  /** 止まりを閉じようとしたときに返す値。既定は true。 */
  closes?: boolean;
  /** タスクが、設計でサブタスクに分けた親か。 */
  split?: boolean;
  delegated?: boolean;
  /** 結果の確認と回答を任せているか。省くと、任せていない。 */
  readonly answering?: boolean;
};

// run-1 の片付けの予定。中止した実行のもので、時刻は中止した時刻である。
const CLEANUP: RunCleanup = {
  runId: "run-1",
  repository: "acme/web",
  branch: "feature/afk-12",
  removeRunFolder: false,
  dueAtMs: NOW.getTime() - 1000,
  afterCancel: true,
};

// タスクの開いた止まり。中身は、やり直すが見ない。
const STOP = {
  id: "stop-1",
  workItemId: "item-1",
  runId: "run-1",
  failureKind: "checks_failed",
  facts: null,
  factsUnreadable: false,
  brief: null,
  agentMessage: null,
  agentMessageTruncated: false,
  askedAt: NOW,
  note: null,
  answeredAt: null,
  answeredEntry: null,
  continuationRunId: null,
  closedAt: null,
} as const;

// 偽の ports でやり直すを組み立て、呼び出しと書き込みを記録する。
function setUp(options: Options = {}) {
  const statuses: [string, WorkItemStatus, WorkItemStatus][] = [];
  const changes: StatusChange[] = [];
  const removed: string[] = [];
  const forgotten: string[] = [];
  const scheduled: RunCleanup[] = [];
  const reopened: string[] = [];
  // 予定の取り出しと worktree の削除の順。
  const steps: string[] = [];
  const retried: string[] = [];
  const retry = createRetryWorkItem({
    documentApprovalDelegated: () => options.delegated ?? false,
    resultAnswersDelegated: () => options.answering ?? false,
    workItems: {
      findById: (id) => {
        const status =
          options.status === undefined ? ITEM.status : options.status;
        return id === ITEM.id && status !== null
          ? { ...ITEM, status, source: options.source ?? ITEM.source }
          : undefined;
      },
      setStatus: (id, from, to, change) => {
        statuses.push([id, from, to]);
        changes.push(change);
        return options.moved ?? true;
      },
    },
    splits: {
      findByParent: (parentId) =>
        options.split === true
          ? {
              parentId,
              runId: "run-1",
              approvedDigest: "digest-1",
              createdAt: NOW,
            }
          : undefined,
    },
    runs: {
      listByWorkItem: () =>
        options.runs ?? [
          run("run-2", "feature/afk-12-2"),
          run("run-1", "feature/afk-12"),
        ],
    },
    git: {
      removeWorktree: async (fullName, path, branch) => {
        steps.push(`remove ${path}`);
        if (options.removeError !== undefined) throw options.removeError;
        removed.push(`${fullName} ${path} ${branch}`);
      },
    },
    inputRequests: {
      findOpen: () => {
        const status =
          options.status === undefined ? ITEM.status : options.status;
        const waits = status === "awaiting_input" || status === "canceled";
        return (options.openStop ?? waits) ? STOP : undefined;
      },
      close: (id) => {
        steps.push(`close ${id}`);
        return options.closes ?? true;
      },
      reopen: (id) => {
        steps.push(`reopen ${id}`);
        reopened.push(id);
      },
    },
    cleanups: {
      take: (runId) => {
        steps.push(`take ${runId}`);
        forgotten.push(runId);
        return runId === CLEANUP.runId ? CLEANUP : undefined;
      },
      schedule: (cleanup) => {
        scheduled.push(cleanup);
      },
    },
    control: { isActive: () => options.active === true },
    dirs: { runs: "/data/runs" },
    clock: { now: () => NOW },
    onRetried: () => {
      retried.push("retried");
    },
  });
  return {
    retry,
    retried,
    statuses,
    changes,
    removed,
    forgotten,
    scheduled,
    reopened,
    steps,
  };
}

describe("createRetryWorkItem", () => {
  test.each([
    ["canceled", "human"],
    ["canceled", "mcp"],
    ["awaiting_children", "human"],
  ] as const)(
    "refuses a %s item that was split into children, from the %s entry, and changes nothing",
    async (status, entry) => {
      const { retry, statuses, removed, forgotten } = setUp({
        status,
        split: true,
      });

      expect(await retry("item-1", entry)).toEqual({
        ok: false,
        reason: "split_not_retryable",
      });
      expect({ statuses, removed, forgotten }).toEqual({
        statuses: [],
        removed: [],
        forgotten: [],
      });
    },
  );

  test("tells that the item went back to todo", async () => {
    const { retry, retried } = setUp();

    await retry("item-1", "human");

    expect(retried).toEqual(["retried"]);
  });

  test("does not tell when the item could not move back", async () => {
    const { retry, retried } = setUp({ moved: false });

    await retry("item-1", "human");

    expect(retried).toEqual([]);
  });

  test.each(["failed", "canceled"] satisfies WorkItemStatus[])(
    "succeeds for a %s item",
    async (status) => {
      const { retry } = setUp({ status });

      expect(await retry("item-1", "human")).toEqual({ ok: true });
    },
  );

  test.each(["failed", "canceled"] satisfies WorkItemStatus[])(
    "moves a %s item back to todo",
    async (status) => {
      const { retry, statuses } = setUp({ status });

      await retry("item-1", "human");

      expect(statuses).toEqual([["item-1", status, "todo"]]);
    },
  );

  test("records the retry as a human change without a run", async () => {
    const { retry, changes } = setUp();

    await retry("item-1", "human");

    expect(changes).toEqual([
      {
        at: NOW,
        actor: "human",
        reason: "retry",
        runId: null,
        withdrawRequests: true,
        resetPatternJudgement: true,
      },
    ]);
  });

  test("does not reset the pattern judgement when the MCP entry retries", async () => {
    const { retry, changes } = setUp();

    await retry("item-1", "mcp");

    expect(changes.map((change) => change.resetPatternJudgement)).toEqual([
      undefined,
    ]);
  });

  test("still moves the item back to todo when the MCP entry retries", async () => {
    const { retry, statuses } = setUp();

    await retry("item-1", "mcp");

    expect(statuses).toEqual([["item-1", "failed", "todo"]]);
  });

  test.each(["awaiting_input", "canceled"] satisfies WorkItemStatus[])(
    "closes the open stop that waits for input when a %s item is retried",
    async (status) => {
      const { retry, changes } = setUp({ status });

      await retry("item-1", "human");

      expect(changes).toEqual([
        {
          at: NOW,
          actor: "human",
          reason: "retry",
          runId: null,
          withdrawRequests: true,
          resetPatternJudgement: true,
          inputRequests: "close",
        },
      ]);
    },
  );

  test("leaves the stops alone when a failed item is retried", async () => {
    const { retry, changes } = setUp({ status: "failed" });

    await retry("item-1", "human");

    expect(changes[0]).not.toHaveProperty("inputRequests");
  });

  test("removes the worktree at the root of the chain for the runs that continue it", async () => {
    const { retry, removed } = setUp({
      status: "awaiting_input",
      runs: [
        { ...run("run-3", "feature/afk-12"), continuesRunId: "run-1" },
        { ...run("run-2", "feature/afk-12"), continuesRunId: "run-1" },
        run("run-1", "feature/afk-12"),
      ],
    });

    await retry("item-1", "human");

    expect(new Set(removed)).toEqual(
      new Set(["acme/web /data/runs/run-1/worktree feature/afk-12"]),
    );
  });

  test("removes the worktrees of every run", async () => {
    const { retry, removed } = setUp();

    await retry("item-1", "human");

    expect(removed).toEqual([
      "acme/web /data/runs/run-2/worktree feature/afk-12-2",
      "acme/web /data/runs/run-1/worktree feature/afk-12",
    ]);
  });

  test("removes the worktree of the run that created the pull request for a revision run", async () => {
    const { retry, removed } = setUp({
      runs: [
        { ...run("run-2", "feature/afk-12"), originRunId: "run-1" },
        run("run-1", "feature/afk-12"),
      ],
    });

    await retry("item-1", "human");

    expect(removed).toEqual([
      "acme/web /data/runs/run-1/worktree feature/afk-12",
      "acme/web /data/runs/run-1/worktree feature/afk-12",
    ]);
  });

  test("forgets the cleanups of every run", async () => {
    const { retry, forgotten } = setUp();

    await retry("item-1", "human");

    expect(forgotten).toEqual(["run-2", "run-1"]);
  });

  test("takes the cleanup of a run before removing its worktree", async () => {
    const { retry, steps } = setUp();

    await retry("item-1", "human");

    expect(steps).toEqual([
      "take run-2",
      "remove /data/runs/run-2/worktree",
      "take run-1",
      "remove /data/runs/run-1/worktree",
    ]);
  });

  test("puts the cleanup back when the worktree cannot be removed", async () => {
    const { retry, scheduled } = setUp({
      runs: [run("run-1", "feature/afk-12")],
      removeError: new Error("locked"),
    });

    await retry("item-1", "human").catch(() => {});

    expect(scheduled).toEqual([CLEANUP]);
  });

  test("throws when the worktree cannot be removed", async () => {
    const error = new Error("locked");
    const { retry } = setUp({ removeError: error });

    expect(
      await retry("item-1", "human").catch((caught: unknown) => caught),
    ).toBe(error);
  });

  describe("the open stop that waits for input", () => {
    test.each(["awaiting_input", "canceled"] satisfies WorkItemStatus[])(
      "closes the stop before anything is awaited when a %s item is retried",
      async (status) => {
        const { retry, steps } = setUp({ status });

        await retry("item-1", "human");

        expect(steps[0]).toBe("close stop-1");
      },
    );

    test("closes the stop before the cleanup is taken or a worktree is removed", async () => {
      const { retry, steps } = setUp({ status: "awaiting_input" });

      await retry("item-1", "human");

      expect(steps.slice(0, 3)).toEqual([
        "close stop-1",
        "take run-2",
        "remove /data/runs/run-2/worktree",
      ]);
    });

    test("leaves the stop alone when a failed item is retried", async () => {
      const { retry, steps } = setUp({ status: "failed" });

      await retry("item-1", "human");

      expect(steps).not.toContain("close stop-1");
    });

    test("leaves the stop alone when the MCP entry is refused", async () => {
      const { retry, steps } = setUp({ status: "awaiting_input" });

      await retry("item-1", "mcp");

      expect(steps).toEqual([]);
    });

    test("leaves the stop alone while a stopped flow has not ended", async () => {
      const { retry, steps } = setUp({
        status: "awaiting_input",
        active: true,
      });

      await retry("item-1", "human");

      expect(steps).toEqual([]);
    });

    test("closes nothing for an item without an open stop", async () => {
      const { retry, steps } = setUp({
        status: "canceled",
        openStop: false,
      });

      await retry("item-1", "human");

      expect(steps).not.toContain("close stop-1");
    });

    test("opens the stop again when a worktree cannot be removed", async () => {
      const { retry, reopened } = setUp({
        status: "awaiting_input",
        removeError: new Error("locked"),
      });

      await retry("item-1", "human").catch(() => {});

      expect(reopened).toEqual(["stop-1"]);
    });

    test("opens the stop again after the cleanup is put back", async () => {
      const { retry, steps } = setUp({
        status: "awaiting_input",
        runs: [run("run-1", "feature/afk-12")],
        removeError: new Error("locked"),
      });

      await retry("item-1", "human").catch(() => {});

      expect(steps).toEqual([
        "close stop-1",
        "take run-1",
        "remove /data/runs/run-1/worktree",
        "reopen stop-1",
      ]);
    });

    test("does not open a stop that it did not close", async () => {
      const { retry, reopened } = setUp({
        status: "awaiting_input",
        closes: false,
        removeError: new Error("locked"),
      });

      await retry("item-1", "human").catch(() => {});

      expect(reopened).toEqual([]);
    });

    test("keeps the stop closed when the status changed while removing", async () => {
      const { retry, reopened } = setUp({
        status: "awaiting_input",
        moved: false,
      });

      await retry("item-1", "human");

      expect(reopened).toEqual([]);
    });
  });

  describe("the cleanup of a chain of runs", () => {
    // run-3 は、run-1 の作業のフォルダで続けた実行。片付けの予定は、作業のフォルダを持つ run-1 の ID で書かれている。
    const CHAIN = [
      { ...run("run-3", "feature/afk-12"), continuesRunId: "run-1" },
      run("run-1", "feature/afk-12"),
    ];

    test("takes the cleanup by the run that owns the worktree", async () => {
      const { retry, steps } = setUp({ status: "canceled", runs: CHAIN });

      await retry("item-1", "human");

      expect(steps).toContain("take run-1");
    });

    test("does not take a key that no cleanup is written under", async () => {
      const { retry, steps } = setUp({ status: "canceled", runs: CHAIN });

      await retry("item-1", "human");

      expect(steps).not.toContain("take run-3");
    });

    test("takes the cleanup before the first worktree is removed", async () => {
      const { retry, steps } = setUp({ status: "canceled", runs: CHAIN });

      await retry("item-1", "human");

      expect(steps.indexOf("take run-1")).toBeLessThan(
        steps.indexOf("remove /data/runs/run-1/worktree"),
      );
    });

    test("puts the cleanup back when the worktree cannot be removed", async () => {
      const { retry, scheduled } = setUp({
        status: "canceled",
        runs: CHAIN,
        removeError: new Error("locked"),
      });

      await retry("item-1", "human").catch(() => {});

      expect(scheduled).toEqual([CLEANUP]);
    });
  });

  test("retries an item without runs", async () => {
    const { retry } = setUp({ runs: [] });

    expect(await retry("item-1", "human")).toEqual({ ok: true });
  });

  test("returns not_found for a missing item", async () => {
    const { retry } = setUp({ status: null });

    expect(await retry("item-1", "human")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each([
    "todo",
    "running",
    "in_review",
    "done",
  ] satisfies WorkItemStatus[])(
    "returns not_retryable for a %s item",
    async (status) => {
      const { retry } = setUp({ status });

      expect(await retry("item-1", "human")).toEqual({
        ok: false,
        reason: "not_retryable",
      });
    },
  );

  test("retries a reported investigation for a human", async () => {
    const { retry } = setUp({ status: "reported" });

    expect(await retry("item-1", "human")).toEqual({ ok: true });
  });

  test("refuses a reported investigation for the MCP entry", async () => {
    const { retry } = setUp({ status: "reported" });

    expect(await retry("item-1", "mcp")).toEqual({
      ok: false,
      reason: "not_retryable",
    });
  });

  test("removes no worktree of a reported investigation for the MCP entry", async () => {
    const { retry, removed } = setUp({ status: "reported" });

    await retry("item-1", "mcp");

    expect(removed).toEqual([]);
  });

  test("refuses an item that waits for input for the MCP entry", async () => {
    const { retry } = setUp({ status: "awaiting_input" });

    expect(await retry("item-1", "mcp")).toEqual({
      ok: false,
      reason: "not_retryable",
    });
  });

  test("removes no worktree of an item that waits for input for the MCP entry", async () => {
    const { retry, removed } = setUp({ status: "awaiting_input" });

    await retry("item-1", "mcp");

    expect(removed).toEqual([]);
  });

  test("retries an item that waits for input for a human", async () => {
    const { retry } = setUp({ status: "awaiting_input" });

    expect(await retry("item-1", "human")).toEqual({ ok: true });
  });

  test.each(["reported", "awaiting_input"] as const)(
    "retries a %s item for the MCP entry while the answers are delegated",
    async (status) => {
      const { retry } = setUp({ status, answering: true });

      expect(await retry("item-1", "mcp")).toEqual({ ok: true });
    },
  );

  test("refuses a held proposal of the factory for the MCP entry", async () => {
    const { retry } = setUp({ status: "on_hold", source: "improvement" });

    expect(await retry("item-1", "mcp")).toEqual({
      ok: false,
      reason: "not_retryable",
    });
  });

  test("removes no worktree of a held proposal for the MCP entry", async () => {
    const { retry, removed } = setUp({
      status: "on_hold",
      source: "improvement",
    });

    await retry("item-1", "mcp");

    expect(removed).toEqual([]);
  });

  test("retries a held proposal for the MCP entry while the approval is delegated", async () => {
    const { retry } = setUp({
      status: "on_hold",
      source: "improvement",
      delegated: true,
    });

    expect(await retry("item-1", "mcp")).toEqual({ ok: true });
  });

  test("retries a held proposal for a human", async () => {
    const { retry } = setUp({ status: "on_hold", source: "improvement" });

    expect(await retry("item-1", "human")).toEqual({ ok: true });
  });

  test("retries a held item of another source for the MCP entry", async () => {
    const { retry } = setUp({ status: "on_hold", source: "mcp" });

    expect(await retry("item-1", "mcp")).toEqual({ ok: true });
  });

  test("retries a failed proposal for the MCP entry", async () => {
    const { retry } = setUp({ status: "failed", source: "improvement" });

    expect(await retry("item-1", "mcp")).toEqual({ ok: true });
  });

  test("retries a canceled item for the MCP entry", async () => {
    const { retry } = setUp({ status: "canceled" });

    expect(await retry("item-1", "mcp")).toEqual({ ok: true });
  });

  test("retries a failed item for the MCP entry", async () => {
    const { retry } = setUp({ status: "failed" });

    expect(await retry("item-1", "mcp")).toEqual({ ok: true });
  });

  test("keeps the worktree of an item it cannot retry", async () => {
    const { retry, removed } = setUp({ status: "running" });

    await retry("item-1", "human");

    expect(removed).toEqual([]);
  });

  test("refuses while a stopped flow of the item has not ended", async () => {
    const { retry } = setUp({ active: true });

    expect(await retry("item-1", "human")).toEqual({
      ok: false,
      reason: "not_retryable",
    });
  });

  test("removes no worktree while a stopped flow has not ended", async () => {
    const { retry, removed } = setUp({ active: true });

    await retry("item-1", "human");

    expect(removed).toEqual([]);
  });

  test("returns not_retryable when the status changed while removing", async () => {
    const { retry } = setUp({ moved: false });

    expect(await retry("item-1", "human")).toEqual({
      ok: false,
      reason: "not_retryable",
    });
  });
});
