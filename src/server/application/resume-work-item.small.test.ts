import { describe, expect, test } from "bun:test";

import type {
  Run,
  RunChanges,
} from "@/server/application/ports/run-repository";
import { createResumeWorkItem } from "@/server/application/resume-work-item";
import type { RunResult } from "@/server/domain/run";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-04T09:00:00.000Z");
const EARLIER = new Date("2026-12-04T08:00:00.000Z");

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 12,
  title: "Add search",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  status: "paused",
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
  startedAt: EARLIER,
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
  sessionId: "session-1",
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: "user",
  pausedAt: EARLIER,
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
  originRunId: null,
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  report: null,
  reportUnreadable: false,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  risk: null,
  targetSha: null,
  conflictHeadSha: null,
};

type Options = {
  /** null なら、作業項目はない。 */
  status?: WorkItemStatus | null;
  /** null なら、実行はない。 */
  runResult?: RunResult | null;
  requestedAt?: Date | null;
  /** 実行の一時停止の理由。省くと、利用者が止めた一時停止。 */
  pauseReason?: Run["pauseReason"];
};

function setUp(options: Options = {}) {
  const updates: [string, RunChanges][] = [];
  const nudges = { count: 0 };
  const resume = createResumeWorkItem({
    workItems: {
      findById: () =>
        options.status === null
          ? undefined
          : { ...ITEM, status: options.status ?? "paused" },
    },
    runs: {
      listByWorkItem: () =>
        options.runResult === null
          ? []
          : [
              {
                ...RUN,
                result: options.runResult ?? "paused",
                resumeRequestedAt: options.requestedAt ?? null,
                pauseReason: options.pauseReason ?? "user",
              },
            ],
      update: (id, changes) => {
        updates.push([id, changes]);
        return true;
      },
    },
    clock: { now: () => NOW },
    onMayStart: () => {
      nudges.count += 1;
    },
  });
  return { resume, updates, nudges };
}

describe("createResumeWorkItem", () => {
  test("records the request on the run", () => {
    const { resume, updates } = setUp();

    resume("item-1");

    expect(updates).toEqual([["run-1", { resumeRequestedAt: NOW }]]);
  });

  test("keeps an earlier request", () => {
    const { resume, updates } = setUp({ requestedAt: EARLIER });

    resume("item-1");

    expect(updates).toEqual([]);
  });

  test("asks the factory to check for a start", () => {
    const { resume, nudges } = setUp();

    resume("item-1");

    expect(nudges.count).toBe(1);
  });

  test("succeeds", () => {
    expect(setUp().resume("item-1")).toEqual({ ok: true });
  });

  // 設計の門と CI のファイルの変更で止めた実行も、「再開」を受け付ける。承認がなければ、再開した実行が同じ理由で止め直す。
  test.each(["design_review", "ci_files_changed"] as const)(
    "accepts the request of a run paused for %s, and leaves the approval to the run",
    (pauseReason) => {
      const { resume, updates } = setUp({ pauseReason });

      expect([resume("item-1"), updates]).toEqual([
        { ok: true },
        [["run-1", { resumeRequestedAt: NOW }]],
      ]);
    },
  );

  test("answers not found for a missing item", () => {
    expect(setUp({ status: null }).resume("item-1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each<[string, Options]>([
    ["an item that is not paused", { status: "running" }],
    [
      "an item that waits for input",
      { status: "awaiting_input", runResult: "failed" },
    ],
    ["no run", { runResult: null }],
    ["a run that is not paused", { runResult: "canceled" }],
  ])("refuses to resume (%s)", (_case, options) => {
    expect(setUp(options).resume("item-1")).toEqual({
      ok: false,
      reason: "not_resumable",
    });
  });

  test("does not ask for a start when it refuses", () => {
    const { resume, nudges } = setUp({ status: "running" });

    resume("item-1");

    expect(nudges.count).toBe(0);
  });
});
