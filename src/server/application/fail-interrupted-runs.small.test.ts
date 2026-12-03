import { describe, expect, test } from "bun:test";

import { createFailInterruptedRuns } from "@/server/application/fail-interrupted-runs";
import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { WorkItemStatus } from "@/server/domain/work-item";

const STARTED_AT = new Date("2026-12-03T08:00:00.000Z");
const NOW = new Date("2026-12-03T09:00:00.000Z");

function run(id: string, workItemId: string): Run {
  return {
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
    finishedAt: null,
    activeMs: 0,
    costUsd: 0,
    sessionId: null,
    prNumber: null,
    prUrl: null,
    extensions: null,
  };
}

// 偽の保存先は、結果を書いた実行を、進行中の実行として返さなくなる。
function setUp(running: readonly Run[]) {
  const remaining = [...running];
  const updates: [string, RunChanges][] = [];
  const statuses: [string, WorkItemStatus, WorkItemStatus][] = [];
  const failInterrupted = createFailInterruptedRuns({
    runs: {
      findRunning: () => remaining[0],
      update: (id, changes) => {
        updates.push([id, changes]);
        remaining.splice(
          remaining.findIndex((item) => item.id === id),
          1,
        );
      },
    },
    workItems: {
      setStatus: (id, from, to) => {
        statuses.push([id, from, to]);
        return true;
      },
    },
    clock: { now: () => NOW },
  });
  return { failInterrupted, updates, statuses };
}

describe("createFailInterruptedRuns", () => {
  test("fails the running run as interrupted", () => {
    const { failInterrupted, updates } = setUp([run("run-1", "item-1")]);

    failInterrupted();

    expect(updates).toEqual([
      [
        "run-1",
        {
          result: "failed",
          failureKind: "interrupted",
          failureDetail: "the factory stopped during the run",
          finishedAt: NOW,
        },
      ],
    ]);
  });

  test("fails the work item of the running run", () => {
    const { failInterrupted, statuses } = setUp([run("run-1", "item-1")]);

    failInterrupted();

    expect(statuses).toEqual([["item-1", "running", "failed"]]);
  });

  test("fails every running run", () => {
    const { failInterrupted, statuses } = setUp([
      run("run-1", "item-1"),
      run("run-2", "item-2"),
    ]);

    failInterrupted();

    expect(statuses.map(([id]) => id)).toEqual(["item-1", "item-2"]);
  });

  test("does nothing without a running run", () => {
    const { failInterrupted, updates } = setUp([]);

    failInterrupted();

    expect(updates).toEqual([]);
  });
});
