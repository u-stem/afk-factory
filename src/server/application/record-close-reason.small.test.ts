import { describe, expect, test } from "bun:test";

import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import { createRecordCloseReason } from "@/server/application/record-close-reason";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-06T09:00:00.000Z");

const CLOSED_RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: NOW,
  startSha: "a".repeat(40),
  phase: "publishing",
  fixCount: 0,
  result: "succeeded",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: NOW,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: 7,
  prUrl: "https://github.com/acme/web/pull/7",
  extensions: null,
  pauseReason: null,
  pausedAt: null,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: "main",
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

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 1,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: "acme/web",
  status: "canceled",
  createdAt: NOW,
  updatedAt: NOW,
  position: 0,
  effectiveProductId: null,
};

function setUp(
  options: {
    readonly item?: WorkItem | undefined;
    readonly run?: Run | undefined;
    readonly closed?: readonly string[];
  } = {},
) {
  const updates: [string, RunChanges][] = [];
  const record = createRecordCloseReason({
    workItems: { findById: () => ("item" in options ? options.item : ITEM) },
    runs: {
      findById: () => ("run" in options ? options.run : CLOSED_RUN),
      closedPullRequestRunIds: () => new Set(options.closed ?? ["run-1"]),
      update: (id, changes) => {
        updates.push([id, changes]);
        return true;
      },
    },
  });
  return { record, updates };
}

describe("createRecordCloseReason", () => {
  test("records the reason on the run", () => {
    const { record, updates } = setUp();

    record("item-1", "run-1", { closeReason: "approach" });

    expect(updates).toEqual([["run-1", { closeReason: "approach" }]]);
  });

  test("answers ok after recording", () => {
    const { record } = setUp();

    expect(record("item-1", "run-1", { closeReason: "approach" })).toEqual({
      ok: true,
    });
  });

  test("records a new reason over the one chosen before", () => {
    const { record, updates } = setUp({
      run: { ...CLOSED_RUN, closeReason: "intent" },
    });

    record("item-1", "run-1", { closeReason: "other" });

    expect(updates).toEqual([["run-1", { closeReason: "other" }]]);
  });

  test.each([
    ["the work item is missing or deleted", { item: undefined }],
    ["the run is missing", { run: undefined }],
    [
      "the run belongs to another work item",
      { run: { ...CLOSED_RUN, workItemId: "item-2" } },
    ],
  ])("answers not_found when %s", (_case, options) => {
    const { record } = setUp(options);

    expect(record("item-1", "run-1", { closeReason: "approach" })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("answers conflict for a run whose pull request was not closed", () => {
    const { record } = setUp({ closed: [] });

    expect(record("item-1", "run-1", { closeReason: "approach" })).toEqual({
      ok: false,
      reason: "conflict",
    });
  });

  test("writes nothing for a run whose pull request was not closed", () => {
    const { record, updates } = setUp({ closed: [] });

    record("item-1", "run-1", { closeReason: "approach" });

    expect(updates).toEqual([]);
  });
});
