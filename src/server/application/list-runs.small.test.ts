import { describe, expect, test } from "bun:test";

import { createListRuns } from "@/server/application/list-runs";
import type { Run } from "@/server/application/ports/run-repository";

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
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: null,
  prUrl: null,
  extensions: null,
};

describe("createListRuns", () => {
  test("returns the runs of the work item", () => {
    const listRuns = createListRuns({
      runs: {
        listByWorkItem: (workItemId) => (workItemId === "item-1" ? [RUN] : []),
      },
    });

    expect(listRuns("item-1")).toEqual([RUN]);
  });
});
