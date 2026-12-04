import { describe, expect, test } from "bun:test";

import { livePausedRuns } from "@/server/application/paused-runs";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-04T09:00:00.000Z");

function pausedRun(id: string, workItemId: string): Run {
  return {
    id,
    workItemId,
    attempt: 1,
    repository: "acme/web",
    branch: `feature/afk-${id}`,
    startedAt: NOW,
    startSha: "a".repeat(40),
    phase: "implementing",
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
    pauseReason: "user",
    pausedAt: NOW,
    resumeAt: null,
    resumeRequestedAt: null,
    pausedMs: 0,
    defaultBranch: null,
  };
}

function itemWith(status: WorkItemStatus): WorkItem {
  return {
    id: "item",
    number: 1,
    title: "t",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status,
    createdAt: NOW,
    updatedAt: NOW,
    position: 0,
    effectiveProductId: null,
  };
}

describe("livePausedRuns", () => {
  test.each([
    ["a paused item", "paused", ["run-1"]],
    ["an item that moved on", "canceled", []],
  ] as const)(
    "keeps only the runs of paused items (%s)",
    (_case, status, expected) => {
      const runs = livePausedRuns({
        runs: { listPaused: () => [pausedRun("run-1", "item-1")] },
        workItems: { findById: () => itemWith(status) },
      });

      expect(runs.map((run) => run.id)).toEqual([...expected]);
    },
  );

  test("drops the runs of deleted items", () => {
    const runs = livePausedRuns({
      runs: { listPaused: () => [pausedRun("run-1", "item-1")] },
      workItems: { findById: () => undefined },
    });

    expect(runs).toEqual([]);
  });
});
