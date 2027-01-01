import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { createContinueWorkItem } from "@/server/application/continue-work-item";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import { createRetryWorkItem } from "@/server/application/retry-work-item";
import { createRunControl } from "@/server/application/run-control";
import { createUncancelWorkItem } from "@/server/application/uncancel-work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { workItems } from "@/server/infrastructure/db/schema";
import { createSqliteDesignRedoRepository } from "@/server/infrastructure/db/sqlite-design-redo-repository";
import { createSqliteInputRequestRepository } from "@/server/infrastructure/db/sqlite-input-request-repository";
import { createSqliteMockupRevisionRepository } from "@/server/infrastructure/db/sqlite-mockup-revision-repository";
import { createSqliteRequirementsRedoRepository } from "@/server/infrastructure/db/sqlite-requirements-redo-repository";
import { createSqliteRunCleanupRepository } from "@/server/infrastructure/db/sqlite-run-cleanup-repository";
import { createSqliteRunDesignRepository } from "@/server/infrastructure/db/sqlite-run-design-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteRunRequirementsRepository } from "@/server/infrastructure/db/sqlite-run-requirements-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { createSqliteWorkItemSplitRepository } from "@/server/infrastructure/db/sqlite-work-item-split-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

// 保存先は本物(SQLite)、git は偽で、やり直すが worktree を消している間に、
// 続きの実行の開始、遅れて届いた「続ける」、中止を元に戻す操作が来ても、消している途中の作業のフォルダの上で動かないかを確かめる。

const T0 = new Date("2026-12-03T09:00:00.000Z");
const T1 = new Date("2026-12-03T09:10:00.000Z");
const T2 = new Date("2026-12-03T09:20:00.000Z");

const FACTS = {
  failedCheck: "test",
  fixCount: 2,
  fixLimit: 2,
  activeMs: 1000,
  costUsd: 0.5,
  budgetUsd: 10,
  budgetLow: false,
  fixNotStarted: false,
  headSha: "a".repeat(40),
  changes: null,
  uncommitted: null,
  reviewFlags: null,
} as const;

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function world() {
  const repository = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  const inputs = createSqliteInputRequestRepository(db);
  const cleanups = createSqliteRunCleanupRepository(db);
  repository.add({
    id: "item-a",
    source: "ui",
    title: "Add search",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "todo",
    createdAt: T0,
    updatedAt: T0,
  });
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-a",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: T0,
  });
  repository.setStatus("item-a", "todo", "running", {
    at: T0,
    actor: "factory",
    reason: "start",
    runId: "run-1",
  });
  return { repository, runs, inputs, cleanups };
}

function parkChange(runId: string): StatusChange {
  return {
    at: T1,
    actor: "factory",
    reason: "checks_failed",
    runId,
    run: { result: "failed", failureKind: "checks_failed", finishedAt: T1 },
  };
}

function stop(id: string, runId: string) {
  return {
    id,
    workItemId: "item-a",
    runId,
    failureKind: "checks_failed",
    facts: FACTS,
    agentMessage: "Which one?",
    agentMessageTruncated: false,
    askedAt: T1,
  } as const;
}

// run-1 が止まって入力待ちになり、人が答えたタスク。続きの実行は、まだ始まっていない。
function answered() {
  const w = world();
  w.repository.parkForInput({
    request: stop("stop-1", "run-1"),
    change: parkChange("run-1"),
  });
  w.inputs.answer("stop-1", "Use the second.", T2, "screen");
  return w;
}

const CONTINUATION = {
  id: "run-2",
  workItemId: "item-a",
  attempt: 2,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: T2,
  continuesRunId: "run-1",
  startSha: "b".repeat(40),
  defaultBranch: "main",
  extensionRepository: null,
  extensionSha: null,
} as const;

const CONTINUE: StatusChange = {
  at: T2,
  actor: "human",
  reason: "input_given",
  runId: "run-2",
};

// やり直すを、本物の保存先と、worktree を消す間に `during` を動かす偽の git で作る。
function retryWith(
  w: ReturnType<typeof world>,
  during: () => Promise<void>,
  fail = false,
) {
  return createRetryWorkItem({
    documentApprovalDelegated: () => false,
    resultAnswersDelegated: () => false,
    workItems: w.repository,
    splits: createSqliteWorkItemSplitRepository(db),
    runs: w.runs,
    inputRequests: w.inputs,
    git: {
      removeWorktree: async () => {
        await during();
        if (fail) throw new Error("locked");
      },
    },
    cleanups: w.cleanups,
    control: createRunControl(),
    dirs: { runs: "/data/runs" },
    clock: { now: () => T2 },
  });
}

function continueWith(w: ReturnType<typeof world>) {
  return createContinueWorkItem({
    workItems: w.repository,
    runs: w.runs,
    inputRequests: w.inputs,
    git: { hasWorktree: async () => true },
    dirs: { runs: "/data/runs" },
    clock: { now: () => T2 },
    onMayStart: () => {},
  });
}

describe("retrying an item that waits for input", () => {
  test("starts no continuation run while the worktree is being removed", async () => {
    const w = answered();
    let started: boolean | undefined;
    const retry = retryWith(w, async () => {
      started = w.repository.startContinuation({
        requestId: "stop-1",
        run: CONTINUATION,
        change: CONTINUE,
      });
    });

    await retry("item-a", "human");

    expect(started).toBe(false);
  });

  test("lists no answered stop for the start check while the worktree is being removed", async () => {
    const w = answered();
    let listed: readonly string[] | undefined;
    const retry = retryWith(w, async () => {
      listed = w.inputs.listAnswered().map((request) => request.id);
    });

    await retry("item-a", "human");

    expect(listed).toEqual([]);
  });

  test("refuses a late continue while the worktree is being removed", async () => {
    const w = world();
    w.repository.parkForInput({
      request: stop("stop-1", "run-1"),
      change: parkChange("run-1"),
    });
    let late: unknown;
    const retry = retryWith(w, async () => {
      late = await continueWith(w)("item-a", {
        inputRequestId: "stop-1",
        note: "late",
        entry: "screen",
      });
    });

    await retry("item-a", "human");

    expect(late).toEqual({ ok: false, reason: "not_continuable" });
  });

  test("leaves the late note unwritten", async () => {
    const w = world();
    w.repository.parkForInput({
      request: stop("stop-1", "run-1"),
      change: parkChange("run-1"),
    });
    const retry = retryWith(w, async () => {
      await continueWith(w)("item-a", {
        inputRequestId: "stop-1",
        note: "x",
        entry: "screen",
      });
    });

    await retry("item-a", "human");

    expect(w.inputs.listByWorkItem("item-a")[0]?.note).toBeNull();
  });

  test("keeps the choice to keep a recording", async () => {
    const w = answered();
    // 着手の前に選んだ値。ここでは、保存先に直に書く。
    db.update(workItems).set({ recording: true }).run();
    const retry = retryWith(w, async () => {});

    await retry("item-a", "human");

    const item = w.repository.findById("item-a");
    expect([item?.status, item?.recording]).toEqual(["todo", true]);
  });

  test("moves the item to todo with the stop closed", async () => {
    const w = answered();
    const retry = retryWith(w, async () => {});

    await retry("item-a", "human");

    expect([
      w.repository.findById("item-a")?.status,
      w.inputs.findOpen("item-a"),
    ]).toEqual(["todo", undefined]);
  });

  test("keeps the item waiting with its answer when the worktree cannot be removed", async () => {
    const w = answered();
    const retry = retryWith(w, async () => {}, true);

    await retry("item-a", "human").catch(() => {});

    expect([
      w.repository.findById("item-a")?.status,
      w.inputs.findOpen("item-a")?.note,
      w.inputs.findOpen("item-a")?.answeredAt,
    ]).toEqual(["awaiting_input", "Use the second.", T2]);
  });

  test("starts the continuation run after the worktree could not be removed", async () => {
    const w = answered();
    const retry = retryWith(w, async () => {}, true);
    await retry("item-a", "human").catch(() => {});

    expect(
      w.repository.startContinuation({
        requestId: "stop-1",
        run: CONTINUATION,
        change: CONTINUE,
      }),
    ).toBe(true);
  });
});

describe("retrying a canceled item whose runs went on after input", () => {
  // run-1 が止まり、人が答えて、続きの run-2 が始まり、また止まった。その後、人が中止した。
  // 片付けの予定は、作業のフォルダを持つ run-1 の ID で書いてある(中止と同じ)。
  function canceledChain() {
    const w = answered();
    w.repository.startContinuation({
      requestId: "stop-1",
      run: CONTINUATION,
      change: CONTINUE,
    });
    w.runs.update("run-2", { phase: "verifying" });
    w.repository.parkForInput({
      request: stop("stop-2", "run-2"),
      change: parkChange("run-2"),
    });
    w.repository.finish("item-a", "awaiting_input", "canceled", {
      at: T2,
      actor: "human",
      reason: "cancel",
      runId: "run-2",
      withdrawRequests: true,
      inputRequests: "unanswer",
      cleanup: {
        kind: "schedule",
        cleanup: {
          runId: "run-1",
          repository: "acme/web",
          branch: "feature/afk-1",
          removeRunFolder: false,
          dueAtMs: T2.getTime(),
          afterCancel: true,
        },
      },
    });
    return w;
  }

  function uncancelWith(w: ReturnType<typeof world>) {
    return createUncancelWorkItem({
      workItems: w.repository,
      runs: w.runs,
      runRequirements: createSqliteRunRequirementsRepository(db),
      requirementsRedos: createSqliteRequirementsRedoRepository(db),
      runDesigns: createSqliteRunDesignRepository(db),
      designRedos: createSqliteDesignRedoRepository(db),
      mockupRevisions: createSqliteMockupRevisionRepository(db),
      git: { hasWorktree: async () => true },
      dirs: { runs: "/data/runs" },
      clock: { now: () => T2 },
    });
  }

  test("refuses to undo the cancel while the worktree is being removed", async () => {
    const w = canceledChain();
    let undone: unknown;
    const retry = retryWith(w, async () => {
      undone = await uncancelWith(w)("item-a");
    });

    await retry("item-a", "human");

    expect(undone).toEqual({ ok: false, reason: "not_undoable" });
  });

  test("leaves no item that waits for input without its worktree", async () => {
    const w = canceledChain();
    const retry = retryWith(w, async () => {
      await uncancelWith(w)("item-a");
    });

    await retry("item-a", "human");

    expect(w.repository.findById("item-a")?.status).toBe("todo");
  });

  test("takes the cleanup written under the run that owns the worktree", async () => {
    const w = canceledChain();
    const retry = retryWith(w, async () => {});

    await retry("item-a", "human");

    expect(w.cleanups.take("run-1")).toBeUndefined();
  });
});

describe("retrying when the item changed while the stop was closed", () => {
  const CANCEL: StatusChange = {
    at: T2,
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
        branch: "feature/afk-1",
        removeRunFolder: false,
        dueAtMs: T2.getTime(),
        afterCancel: true,
      },
    },
  };

  function uncancelWith(w: ReturnType<typeof world>) {
    return createUncancelWorkItem({
      workItems: w.repository,
      runs: w.runs,
      runRequirements: createSqliteRunRequirementsRepository(db),
      requirementsRedos: createSqliteRequirementsRedoRepository(db),
      runDesigns: createSqliteRunDesignRepository(db),
      designRedos: createSqliteDesignRedoRepository(db),
      mockupRevisions: createSqliteMockupRevisionRepository(db),
      git: { hasWorktree: async () => true },
      dirs: { runs: "/data/runs" },
      clock: { now: () => T2 },
    });
  }

  // 「やり直す」で止まりが閉じている間に、人が中止した。中止は、閉じた止まりの答えを外せない。
  async function canceledDuringFailedRemoval() {
    const w = answered();
    const retry = retryWith(
      w,
      async () => {
        w.repository.finish("item-a", "awaiting_input", "canceled", CANCEL);
      },
      true,
    );
    await retry("item-a", "human").catch(() => {});
    return w;
  }

  test("leaves no answered stop to start after the cancel is undone", async () => {
    const w = await canceledDuringFailedRemoval();
    await uncancelWith(w)("item-a");

    expect(w.inputs.listAnswered()).toEqual([]);
  });

  test("keeps the note of the stop for the person to read again", async () => {
    const w = await canceledDuringFailedRemoval();
    await uncancelWith(w)("item-a");

    expect(w.inputs.findOpen("item-a")?.note).toBe("Use the second.");
  });

  test("waits for the person to press continue again after the cancel is undone", async () => {
    const w = await canceledDuringFailedRemoval();
    await uncancelWith(w)("item-a");

    expect([
      w.repository.findById("item-a")?.status,
      w.inputs.findOpen("item-a")?.answeredAt,
    ]).toEqual(["awaiting_input", null]);
  });

  test("leaves no open stop on an item that another retry moved to todo", async () => {
    const w = answered();
    w.repository.finish("item-a", "awaiting_input", "canceled", {
      at: T2,
      actor: "human",
      reason: "cancel",
      runId: "run-1",
    });
    const second = retryWith(w, async () => {});
    const first = retryWith(
      w,
      async () => {
        await second("item-a", "mcp");
      },
      true,
    );

    await first("item-a", "human").catch(() => {});

    expect([
      w.repository.findById("item-a")?.status,
      w.inputs.findOpen("item-a"),
    ]).toEqual(["todo", undefined]);
  });
});
