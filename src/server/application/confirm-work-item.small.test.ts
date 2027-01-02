import { describe, expect, test } from "bun:test";

import { createConfirmWorkItem } from "@/server/application/confirm-work-item";
import type { PostMergeRecord } from "@/server/application/ports/post-merge-watch-store";
import type { Run } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { InvestigationReport } from "@/server/domain/investigation";
import { POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS } from "@/server/domain/post-merge";
import type { WorkItem } from "@/server/domain/work-item";

const NOW = new Date("2026-12-10T09:00:00.000Z");

const REPORT: InvestigationReport = {
  overview: "What the cache does.",
  conclusion: "The cache is stale.",
  confidence: "medium",
  confidenceReason: "I read the code.",
  findings: [],
  scope: [],
  unverified: [],
  nextSteps: [],
  unstructured: false,
  truncated: false,
};

const ITEM: WorkItem = {
  id: "item-1",
  source: "ui",
  number: 1,
  title: "Why is it slow?",
  kind: "investigation",
  description: "",
  productId: null,
  effectiveProductId: null,
  repository: null,
  position: 0,
  status: "reported",
  createdAt: NOW,
  updatedAt: NOW,
};

function run(id: string, overrides: Partial<Run> = {}): Run {
  return {
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId: "item-1",
    attempt: 1,
    repository: "acme/web",
    branch: "chore/afk-1",
    startedAt: NOW,
    startSha: null,
    phase: "reporting",
    fixCount: 0,
    result: "succeeded",
    failureKind: null,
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
    targetSha: null,
    conflictHeadSha: null,
    placeKind: null,
    report: REPORT,
    reportUnreadable: false,
    reviewReport: null,
    reviewReportUnreadable: false,
    changeSummary: null,
    autoReviewReasons: null,
    ...overrides,
  };
}

type Options = {
  readonly item?: WorkItem | undefined;
  readonly runs?: readonly Run[];
  readonly finished?: boolean;
  /** マージの後の CI の記録。省くと、記録がない。 */
  readonly record?: PostMergeRecord | null;
};

function setUp(options: Options = {}) {
  const finishes: {
    id: string;
    from: string;
    to: string;
    change: StatusChange;
  }[] = [];
  const confirm = createConfirmWorkItem({
    workItems: {
      findById: () => ("item" in options ? options.item : ITEM),
      finish: (id, from, to, change) => {
        finishes.push({ id, from, to, change });
        return options.finished ?? true;
      },
    },
    runs: { listByWorkItem: () => options.runs ?? [run("run-2")] },
    postMerge: { findRecord: () => options.record ?? null },
    clock: { now: () => NOW },
  });
  return { confirm, finishes };
}

describe("createConfirmWorkItem", () => {
  test("finishes a reported investigation as the human, with the reason confirmed", () => {
    const { confirm, finishes } = setUp();

    confirm("item-1", { runId: "run-2", entry: "screen" });

    expect(finishes).toEqual([
      {
        id: "item-1",
        from: "reported",
        to: "done",
        change: {
          at: NOW,
          actor: "human",
          reason: "confirmed",
          runId: "run-2",
          entry: "screen",
        },
      },
    ]);
  });

  test("records the entry that confirmed", () => {
    const { confirm, finishes } = setUp();

    confirm("item-1", { runId: "run-2", entry: "mcp" });

    expect(finishes[0]?.change.entry).toBe("mcp");
  });

  test("answers ok when it finished the item", () => {
    expect(
      setUp().confirm("item-1", { runId: "run-2", entry: "screen" }),
    ).toEqual({ ok: true });
  });

  test("answers not_found for an item that does not exist", () => {
    expect(
      setUp({ item: undefined }).confirm("item-1", {
        runId: "run-2",
        entry: "screen",
      }),
    ).toEqual({ ok: false, reason: "not_found" });
  });

  test("answers not_confirmable for an item that is not reported", () => {
    const { confirm } = setUp({
      item: { ...ITEM, status: "todo" },
    });

    expect(confirm("item-1", { runId: "run-2", entry: "screen" })).toEqual({
      ok: false,
      reason: "not_confirmable",
    });
  });

  test("answers run_changed when the person saw an older run", () => {
    const { confirm } = setUp({ runs: [run("run-2"), run("run-1")] });

    expect(confirm("item-1", { runId: "run-1", entry: "screen" })).toEqual({
      ok: false,
      reason: "run_changed",
    });
  });

  test("does not write anything when it refuses", () => {
    const { confirm, finishes } = setUp({ runs: [run("run-2")] });

    confirm("item-1", { runId: "run-1", entry: "screen" });

    expect(finishes).toEqual([]);
  });

  test("ignores a revision run when it looks for the latest run", () => {
    const { confirm } = setUp({
      runs: [run("run-3", { originRunId: "run-2" }), run("run-2")],
    });

    expect(confirm("item-1", { runId: "run-2", entry: "screen" })).toEqual({
      ok: true,
    });
  });

  test("answers conflict when the status moved before the write", () => {
    expect(
      setUp({ finished: false }).confirm("item-1", {
        runId: "run-2",
        entry: "screen",
      }),
    ).toEqual({ ok: false, reason: "conflict" });
  });
});

describe("createConfirmWorkItem for an item that waits for the CI after the merge", () => {
  const MERGED_AT = new Date(
    NOW.getTime() - POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS,
  );
  const WAITING: WorkItem = {
    ...ITEM,
    kind: "feature",
    status: "merge_checking",
  };
  const FAILED: PostMergeRecord = {
    runId: "run-2",
    mergedAt: MERGED_AT,
    ci: "failed",
  };

  test("finishes the item from the waiting state as the human when the CI failed", () => {
    const { confirm, finishes } = setUp({ item: WAITING, record: FAILED });

    confirm("item-1", { runId: "run-2", entry: "screen" });

    expect(finishes).toEqual([
      {
        id: "item-1",
        from: "merge_checking",
        to: "done",
        change: {
          at: NOW,
          actor: "human",
          reason: "confirmed",
          runId: "run-2",
          entry: "screen",
        },
      },
    ]);
  });

  test("finishes the item when the CI did not finish within the time", () => {
    expect(
      setUp({
        item: WAITING,
        record: { ...FAILED, ci: null },
      }).confirm("item-1", { runId: "run-2", entry: "screen" }),
    ).toEqual({ ok: true });
  });

  test("answers not_confirmable while the item still waits", () => {
    expect(
      setUp({
        item: WAITING,
        record: { ...FAILED, ci: null, mergedAt: NOW },
      }).confirm("item-1", { runId: "run-2", entry: "screen" }),
    ).toEqual({ ok: false, reason: "not_confirmable" });
  });

  test("answers not_confirmable when there is no record of the merge", () => {
    expect(
      setUp({ item: WAITING }).confirm("item-1", {
        runId: "run-2",
        entry: "screen",
      }),
    ).toEqual({ ok: false, reason: "not_confirmable" });
  });
});
