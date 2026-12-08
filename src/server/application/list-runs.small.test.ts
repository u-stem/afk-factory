import { describe, expect, test } from "bun:test";

import { createListRuns } from "@/server/application/list-runs";
import type { Run } from "@/server/application/ports/run-repository";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-03T09:00:00.000Z");

const RUN: Run = {
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-12",
  startedAt: NOW,
  startSha: null,
  phase: "preparing",
  fixCount: 0,
  result: "running",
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
  closeReason: null,
  humanCommitCount: null,
  setupDraft: null,
  setupVersion: 0,
  setupApproval: null,
  setupNotice: null,
  setupVerification: null,
};

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "todo",
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

function listRuns(closed: readonly string[] = []) {
  return createListRuns({
    runs: {
      listByWorkItem: (workItemId) => (workItemId === "item-1" ? [RUN] : []),
      closedPullRequestRunIds: () => new Set(closed),
    },
    workItems: { findById: (id) => (id === "item-1" ? ITEM : undefined) },
  });
}

describe("createListRuns", () => {
  test("returns the runs of the work item", () => {
    expect(listRuns()("item-1")).toEqual([{ ...RUN, prClosed: false }]);
  });

  test("returns an empty list for a work item without runs", () => {
    const list = createListRuns({
      runs: {
        listByWorkItem: () => [],
        closedPullRequestRunIds: () => new Set(),
      },
      workItems: { findById: () => ITEM },
    });

    expect(list("item-1")).toEqual([]);
  });

  test("returns undefined for a work item that is missing or deleted", () => {
    expect(listRuns()("item-2")).toBeUndefined();
  });

  test("says which runs had their pull request closed", () => {
    expect(listRuns(["run-1"])("item-1")?.map((run) => run.prClosed)).toEqual([
      true,
    ]);
  });
});
