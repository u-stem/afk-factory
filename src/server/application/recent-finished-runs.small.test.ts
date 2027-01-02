import { describe, expect, test } from "bun:test";

import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createRecentFinishedRuns } from "@/server/application/recent-finished-runs";
import type { NewInputRequest } from "@/server/domain/input-request";

type StatusChange = Parameters<WorkItemRepository["setStatus"]>[3];

function run(id: string): Run {
  return {
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId: "item-1",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: new Date(0),
    startSha: null,
    phase: "implementing",
    fixCount: 0,
    result: "failed",
    failureKind: "checks_failed",
    failureDetail: null,
    failedCheck: null,
    finishedAt: new Date(0),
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

function setUp() {
  const reads: number[] = [];
  let recent: readonly Run[] = [run("run-a")];
  const base: Pick<RunRepository, "listRecentlyFinished" | "update"> = {
    listRecentlyFinished: (limit: number) => {
      reads.push(limit);
      return recent;
    },
    update: () => true,
  };
  const calls: string[] = [];
  const baseItems: Pick<
    WorkItemRepository,
    "setStatus" | "finish" | "parkForInput" | "purgeDeletedBefore"
  > = {
    setStatus: () => {
      calls.push("setStatus");
      return true;
    },
    finish: () => {
      calls.push("finish");
      return true;
    },
    parkForInput: () => {
      calls.push("parkForInput");
      return true;
    },
    purgeDeletedBefore: () => {
      calls.push("purge");
      return 3;
    },
  };
  const cache = createRecentFinishedRuns({ runs: base });
  return {
    cache,
    reads,
    calls,
    runs: cache.trackRuns(base),
    items: cache.trackWorkItems(baseItems),
    replace: (next: readonly Run[]) => {
      recent = next;
    },
  };
}

const CHANGE: StatusChange = {
  at: new Date(0),
  actor: "factory",
  reason: "pr_created",
  runId: "run-a",
};

const REQUEST: NewInputRequest = {
  id: "input-1",
  workItemId: "item-1",
  runId: "run-a",
  failureKind: "checks_failed",
  facts: {
    failedCheck: null,
    fixCount: 0,
    fixLimit: 2,
    activeMs: 0,
    costUsd: 0,
    budgetUsd: 10,
    budgetLow: false,
    fixNotStarted: false,
    headSha: null,
    changes: null,
    uncommitted: null,
    reviewFlags: null,
  },
  agentMessage: null,
  agentMessageTruncated: false,
  askedAt: new Date(0),
};

describe("createRecentFinishedRuns", () => {
  test("reads the runs from the repository on the first call", () => {
    const { cache } = setUp();

    expect(cache.recent().map((r) => r.id)).toEqual(["run-a"]);
  });

  test("reads only once while no run finishes", () => {
    const { cache, reads } = setUp();

    cache.recent();
    cache.recent();

    expect(reads).toHaveLength(1);
  });

  test("asks for enough runs to skip the aborted ones", () => {
    const { cache, reads } = setUp();

    cache.recent();

    expect(reads).toEqual([10]);
  });

  test("reads again after invalidated", () => {
    const { cache, reads } = setUp();
    cache.recent();

    cache.invalidate();
    cache.recent();

    expect(reads).toHaveLength(2);
  });

  test("returns the new runs after invalidated", () => {
    const { cache, replace } = setUp();
    cache.recent();
    replace([run("run-b")]);

    cache.invalidate();

    expect(cache.recent().map((r) => r.id)).toEqual(["run-b"]);
  });

  describe("the tracked run repository", () => {
    test("invalidates when a run gets a finish time", () => {
      const { cache, reads, runs } = setUp();
      cache.recent();

      runs.update("run-a", { finishedAt: new Date(1) });
      cache.recent();

      expect(reads).toHaveLength(2);
    });

    test("invalidates when a run loses its finish time", () => {
      const { cache, reads, runs } = setUp();
      cache.recent();

      runs.update("run-a", { finishedAt: null });
      cache.recent();

      expect(reads).toHaveLength(2);
    });

    test("keeps the result for an update that does not touch the finish time", () => {
      const { cache, reads, runs } = setUp();
      cache.recent();

      runs.update("run-a", { phase: "verifying" });
      cache.recent();

      expect(reads).toHaveLength(1);
    });

    test("returns what the repository returns", () => {
      const { runs } = setUp();

      expect(runs.update("run-a", { finishedAt: new Date(1) })).toBe(true);
    });
  });

  describe("the tracked work item repository", () => {
    // 状態を移す3つの書き方。どれも、実行の変更を一緒に書ける。
    const WRITES = [
      [
        "setStatus",
        (items: ReturnType<typeof setUp>["items"], change: StatusChange) =>
          items.setStatus("item-1", "running", "failed", change),
      ],
      [
        "finish",
        (items: ReturnType<typeof setUp>["items"], change: StatusChange) =>
          items.finish("item-1", "running", "done", change),
      ],
      [
        "parkForInput",
        (items: ReturnType<typeof setUp>["items"], change: StatusChange) =>
          items.parkForInput({ request: REQUEST, change }),
      ],
    ] as const;

    test.each(WRITES)(
      "invalidates when %s writes a finish time of a run",
      (_method, write) => {
        const { cache, reads, items } = setUp();
        cache.recent();

        write(items, { ...CHANGE, run: { finishedAt: new Date(1) } });
        cache.recent();

        expect(reads).toHaveLength(2);
      },
    );

    test.each(WRITES)(
      "keeps the result when %s writes no finish time of a run",
      (_method, write) => {
        const { cache, reads, items } = setUp();
        cache.recent();

        write(items, { ...CHANGE, run: { phase: "verifying" } });
        cache.recent();

        expect(reads).toHaveLength(1);
      },
    );

    test.each(WRITES)(
      "keeps the result when %s writes no change of a run",
      (_method, write) => {
        const { cache, reads, items } = setUp();
        cache.recent();

        write(items, CHANGE);
        cache.recent();

        expect(reads).toHaveLength(1);
      },
    );

    test.each(WRITES)("returns what %s returns", (_method, write) => {
      const { items } = setUp();

      expect(write(items, CHANGE)).toBe(true);
    });

    test("invalidates when deleted work items are purged, because their runs go", () => {
      const { cache, reads, items } = setUp();
      cache.recent();

      const purged = items.purgeDeletedBefore(0, 0);
      cache.recent();

      expect([purged, reads.length]).toEqual([3, 2]);
    });
  });
});
