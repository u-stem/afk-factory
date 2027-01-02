import { describe, expect, test } from "bun:test";

import { createPauseInterruptedRuns } from "@/server/application/pause-interrupted-runs";
import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { WorkItemStatus } from "@/server/domain/work-item";

const STARTED_AT = new Date("2026-12-03T08:00:00.000Z");
const NOW = new Date("2026-12-03T09:00:00.000Z");

function run(id: string, workItemId: string): Run {
  return {
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId,
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-12",
    startedAt: STARTED_AT,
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
}

function setUp(running: readonly Run[], moved = false) {
  const updates: [string, RunChanges][] = [];
  const statuses: [string, WorkItemStatus, WorkItemStatus, StatusChange][] = [];
  const scheduled: RunCleanup[] = [];
  // 予定を足したことと、実行を書いたことの順。
  const steps: string[] = [];
  const pauseInterrupted = createPauseInterruptedRuns({
    survivors: {
      reap: () => {
        steps.push("reap");
        return 0;
      },
    },
    runs: {
      listRunning: () => running,
      update: (id, changes) => {
        updates.push([id, changes]);
        steps.push("update");
        return true;
      },
    },
    cleanups: {
      schedule: (planned) => {
        scheduled.push(planned);
        steps.push("schedule");
      },
    },
    workItems: {
      setStatus: (id, from, to, change) => {
        statuses.push([id, from, to, change]);
        steps.push("setStatus");
        return !moved;
      },
    },
    clock: { now: () => NOW },
  });
  return { pauseInterrupted, updates, statuses, scheduled, steps };
}

describe("createPauseInterruptedRuns", () => {
  // 一時停止にするときに、実行へ一緒に書く変更。
  const PAUSE = {
    result: "paused",
    pauseReason: "factory_stopped",
    pausedAt: NOW,
    resumeAt: null,
    resumeRequestedAt: null,
  } as const;

  test("stops the surviving children of the previous process before it pauses a run", () => {
    const { pauseInterrupted, steps } = setUp([run("run-1", "item-1")]);

    pauseInterrupted();

    expect(steps).toEqual(["reap", "setStatus"]);
  });

  test("stops the surviving children even when no run is left running", () => {
    const { pauseInterrupted, steps } = setUp([]);

    pauseInterrupted();

    expect(steps).toEqual(["reap"]);
  });

  test("pauses every running item and its run in one factory change", () => {
    const { pauseInterrupted, statuses } = setUp([
      run("run-1", "item-1"),
      run("run-2", "item-2"),
    ]);

    pauseInterrupted();

    expect(statuses).toEqual([
      [
        "item-1",
        "running",
        "paused",
        {
          at: NOW,
          actor: "factory",
          reason: "factory_stopped",
          runId: "run-1",
          run: PAUSE,
        },
      ],
      [
        "item-2",
        "running",
        "paused",
        {
          at: NOW,
          actor: "factory",
          reason: "factory_stopped",
          runId: "run-2",
          run: PAUSE,
        },
      ],
    ]);
  });

  test("writes nothing more on the run of a paused item", () => {
    const { pauseInterrupted, updates } = setUp([run("run-1", "item-1")]);

    pauseInterrupted();

    expect(updates).toEqual([]);
  });

  test("fails the run of an item that moved on", () => {
    const { pauseInterrupted, updates } = setUp([run("run-1", "item-1")], true);

    pauseInterrupted();

    expect(updates).toEqual([
      [
        "run-1",
        {
          result: "failed",
          failureKind: "agent_error",
          failureDetail:
            "the factory stopped during the run, and the work item had already moved on",
          finishedAt: NOW,
          failedCheck: null,
        },
      ],
    ]);
  });

  test("schedules the cleanup of the run of an item that moved on", () => {
    const { pauseInterrupted, scheduled } = setUp(
      [run("run-1", "item-1")],
      true,
    );

    pauseInterrupted();

    expect(scheduled).toEqual([
      {
        runId: "run-1",
        repository: "acme/web",
        branch: "feature/afk-12",
        removeRunFolder: false,
        dueAtMs: NOW.getTime(),
      },
    ]);
  });

  test("schedules the cleanup before failing the run", () => {
    const { pauseInterrupted, steps } = setUp([run("run-1", "item-1")], true);

    pauseInterrupted();

    expect(steps).toEqual(["reap", "setStatus", "schedule", "update"]);
  });

  test("schedules no cleanup for the run of a paused item", () => {
    const { pauseInterrupted, scheduled } = setUp([run("run-1", "item-1")]);

    pauseInterrupted();

    expect(scheduled).toEqual([]);
  });

  test("clears the failed check of a moved-on run that was fixing it", () => {
    const { pauseInterrupted, updates } = setUp(
      [{ ...run("run-1", "item-1"), phase: "fixing", failedCheck: "lint" }],
      true,
    );

    pauseInterrupted();

    expect(updates[0]?.[1].failedCheck).toBeNull();
  });

  describe("a continuation run", () => {
    const CONTINUATION = { ...run("run-2", "item-1"), continuesRunId: "run-1" };

    test("pauses the item and the run like any other run", () => {
      const { pauseInterrupted, statuses } = setUp([CONTINUATION]);

      pauseInterrupted();

      expect(statuses).toEqual([
        [
          "item-1",
          "running",
          "paused",
          {
            at: NOW,
            actor: "factory",
            reason: "factory_stopped",
            runId: "run-2",
            run: PAUSE,
          },
        ],
      ]);
    });

    test("schedules the cleanup by the run at the root when the item moved on", () => {
      const { pauseInterrupted, scheduled } = setUp([CONTINUATION], true);

      pauseInterrupted();

      expect(scheduled.map((planned) => planned.runId)).toEqual(["run-1"]);
    });
  });

  describe("a revision run", () => {
    const REVISION = { ...run("run-2", "item-1"), originRunId: "run-1" };

    test("pauses the item and the run like any other run", () => {
      const { pauseInterrupted, statuses } = setUp([REVISION]);

      pauseInterrupted();

      expect(statuses).toEqual([
        [
          "item-1",
          "running",
          "paused",
          {
            at: NOW,
            actor: "factory",
            reason: "factory_stopped",
            runId: "run-2",
            run: PAUSE,
          },
        ],
      ]);
    });

    test("schedules no cleanup of the worktree and the branch of the run that made the pull request", () => {
      const { pauseInterrupted, scheduled } = setUp([REVISION]);

      pauseInterrupted();

      expect(scheduled).toEqual([]);
    });

    test("fails the run of an item that moved on without scheduling a cleanup", () => {
      const { pauseInterrupted, scheduled, updates } = setUp([REVISION], true);

      pauseInterrupted();

      expect({ failed: updates.map(([id]) => id), scheduled }).toEqual({
        failed: ["run-2"],
        scheduled: [],
      });
    });
  });
});
