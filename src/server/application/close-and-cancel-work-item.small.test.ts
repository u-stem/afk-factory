import { describe, expect, test } from "bun:test";

import { createCloseAndCancelWorkItem } from "@/server/application/close-and-cancel-work-item";
import type {
  PullRequestHost,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";
import type {
  InReviewRun,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { ChangeRequestEntryKind } from "@/server/domain/change-request";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { CloseReason } from "@/server/domain/run";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

const NOW = new Date("2026-12-09T09:00:00.000Z");

function item(status: WorkItemStatus): WorkItem {
  return {
    id: "item-1",
    source: "ui",
    number: 12,
    title: "Add search",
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

function run(id: string, prNumber: number | null = 7): InReviewRun {
  return {
    extensionRepository: null,
    extensionSha: null,
    id,
    workItemId: "item-1",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-12",
    startedAt: NOW,
    startSha: "a".repeat(40),
    phase: "publishing",
    fixCount: 0,
    result: "succeeded",
    failureKind: null,
    failureDetail: null,
    failedCheck: null,
    finishedAt: NOW,
    activeMs: 1000,
    costUsd: 1,
    sessionId: "session-1",
    prNumber,
    prUrl: prNumber === null ? null : `https://github.com/acme/web/pull/7`,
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
    workItemKind: "feature",
  };
}

type Options = {
  /** null ならタスクがない。 */
  readonly stored?: WorkItem | null;
  /** 確認待ちの実行。 */
  readonly inReview?: readonly InReviewRun[];
  /** PR を閉じた後に見える、確認待ちの実行。省くと `inReview` のまま。 */
  readonly inReviewAfterClose?: readonly InReviewRun[];
  /** PR を閉じた後に読むタスク。省くと `stored` のまま。 */
  readonly storedAfterClose?: WorkItem | null;
  readonly status?: PullRequestStatus | undefined;
  readonly closeResult?: Awaited<ReturnType<PullRequestHost["close"]>>;
  /** 状態を移せたか。 */
  readonly finished?: boolean;
  /** 状態の履歴が、PR を閉じたと残している実行の ID。 */
  readonly closedRunIds?: readonly string[];
  readonly removeError?: Error;
  /** 並んでいる依頼の中身の種別。テストが書き換えると、途中で依頼が来たことになる。 */
  readonly queued?: ChangeRequestEntryKind[];
  /** 閉じる前から実行にある、閉じた理由。 */
  readonly storedReason?: CloseReason;
  /** 重なったもう1つの操作が、先に残した入口。 */
  readonly storedEntry?: DecisionEntry;
  /** 新しい作業の開始を止めているか。テストが `active` を書き換えると、途中で止める頼みが来たことになる。 */
  readonly hold?: { active: boolean };
  /** PR の状態を読んだときに呼ぶ。読む間に、止める頼みが来るなどを起こす。 */
  readonly onState?: () => void;
};

// 偽の ports で組み立て、呼び出しを順に記録する。
function setUp(options: Options = {}) {
  const { stored = item("in_review"), inReview = [run("run-1")] } = options;
  const steps: string[] = [];
  const finishes: { from: string; to: string; change: StatusChange }[] = [];
  const updates: { id: string; changes: RunChanges }[] = [];
  const scheduled: RunCleanup[] = [];
  const errors: unknown[] = [];
  let closedAlready = false;
  const reviewed: string[] = [];
  const closeAndCancel = createCloseAndCancelWorkItem({
    // レビューのタスクを終わらせる決めは、別のユースケースが持つ。ここでは、何を渡して呼ぶかだけを記録する。
    finishReviews: (origin, state) => {
      reviewed.push(`${origin.workItemId} ${state}`);
    },
    workItems: {
      findById: (id) => {
        const current =
          closedAlready && "storedAfterClose" in options
            ? options.storedAfterClose
            : stored;
        return current?.id === id ? current : undefined;
      },
      finish: (_id, from, to, change) => {
        steps.push("finish");
        finishes.push({ from, to, change });
        return options.finished ?? true;
      },
    },
    runs: {
      listInReview: () =>
        closedAlready ? (options.inReviewAfterClose ?? inReview) : inReview,
      closedPullRequestRunIds: () => new Set(options.closedRunIds ?? []),
      findById: (id) => {
        const found = [...inReview, run(id)].find((r) => r.id === id);
        return found === undefined
          ? undefined
          : {
              ...found,
              closeReason: options.storedReason ?? null,
              closeEntry: options.storedEntry ?? null,
            };
      },
      update: (id, changes) => {
        steps.push("update run");
        updates.push({ id, changes });
        return true;
      },
    },
    hold: { active: () => options.hold?.active === true },
    changeRequests: {
      findQueued: (workItemId) => {
        const kinds = options.queued ?? [];
        return kinds.length === 0
          ? undefined
          : {
              id: "request-1",
              workItemId,
              originRunId: "run-1",
              entries: kinds.map((kind, index) => ({
                id: `entry-${index}`,
                kind,
                github: null,
                body: "Rename it.",
                reply: null,
              })),
              requestedAt: NOW,
              runId: null,
              withdrawnAt: null,
            };
      },
    },
    pullRequests: {
      state: async () => {
        steps.push("state");
        options.onState?.();
        return "status" in options
          ? options.status
          : {
              state: "open",
              mergeable: "mergeable",
              baseRefName: "main",
              headSha: null,
              approved: false,
              autoMerge: false,
            };
      },
      close: async (input) => {
        steps.push(`close ${input.fullName}#${input.number}`);
        closedAlready = true;
        return options.closeResult ?? { ok: true, detail: "" };
      },
    },
    git: {
      removeWorktree: async (fullName, path, branch) => {
        steps.push(`remove ${fullName} ${path} ${branch}`);
        if (options.removeError !== undefined) throw options.removeError;
      },
    },
    cleanups: {
      schedule: (cleanup) => {
        steps.push("schedule");
        scheduled.push(cleanup);
      },
    },
    dirs: { runs: "/data/runs" },
    clock: { now: () => NOW },
    onError: (error) => {
      errors.push(error);
    },
  });
  return {
    closeAndCancel,
    steps,
    finishes,
    updates,
    reviewed,
    scheduled,
    errors,
  };
}

const INPUT = {
  closeReason: "approach",
  prNumber: 7,
  entry: "screen",
} as const;

describe("createCloseAndCancelWorkItem while the factory holds new work", () => {
  test("refuses with factory_held", async () => {
    const { closeAndCancel } = setUp({ hold: { active: true } });

    expect(await closeAndCancel("item-1", INPUT)).toEqual({
      ok: false,
      reason: "factory_held",
    });
  });

  test("runs nothing", async () => {
    const { closeAndCancel, steps } = setUp({ hold: { active: true } });

    await closeAndCancel("item-1", INPUT);

    expect(steps).toEqual([]);
  });

  test("refuses before it looks at the item", async () => {
    const { closeAndCancel } = setUp({ hold: { active: true }, stored: null });

    expect(await closeAndCancel("item-1", INPUT)).toEqual({
      ok: false,
      reason: "factory_held",
    });
  });

  test("does not close the pull request when the hold begins while it reads the state", async () => {
    const hold = { active: false };
    const { closeAndCancel, steps } = setUp({
      hold,
      onState: () => {
        hold.active = true;
      },
    });

    await closeAndCancel("item-1", INPUT);

    expect(steps).toEqual(["state"]);
  });

  test("refuses with factory_held when the hold begins while it reads the state", async () => {
    const hold = { active: false };
    const { closeAndCancel } = setUp({
      hold,
      onState: () => {
        hold.active = true;
      },
    });

    expect(await closeAndCancel("item-1", INPUT)).toEqual({
      ok: false,
      reason: "factory_held",
    });
  });

  test("closes the pull request again once the hold is over", async () => {
    const hold = { active: true };
    const { closeAndCancel } = setUp({ hold });
    await closeAndCancel("item-1", INPUT);
    hold.active = false;

    expect(await closeAndCancel("item-1", INPUT)).toEqual({ ok: true });
  });
});

describe("createCloseAndCancelWorkItem", () => {
  test("succeeds for an item in review", async () => {
    const { closeAndCancel } = setUp();

    expect(await closeAndCancel("item-1", INPUT)).toEqual({ ok: true });
  });

  test("checks the pull request, closes it, finishes the item and removes the worktree, in this order", async () => {
    const { closeAndCancel, steps } = setUp();

    await closeAndCancel("item-1", INPUT);

    expect(steps).toEqual([
      "state",
      "close acme/web#7",
      "finish",
      "remove acme/web /data/runs/run-1/worktree feature/afk-12",
    ]);
  });

  test("hands the closed pull request to the finish of its review items", async () => {
    const { closeAndCancel, reviewed } = setUp();

    await closeAndCancel("item-1", INPUT);

    expect(reviewed).toEqual(["item-1 closed"]);
  });

  test("leaves the review items alone when gh cannot close the pull request", async () => {
    const { closeAndCancel, reviewed } = setUp({
      closeResult: { ok: false, detail: "exit 1", unconfirmed: false },
    });

    await closeAndCancel("item-1", INPUT);

    expect(reviewed).toEqual([]);
  });

  test("leaves the review items alone when the item was not finished after gh closed the pull request", async () => {
    const { closeAndCancel, reviewed } = setUp({
      finished: false,
      storedAfterClose: item("running"),
    });

    await closeAndCancel("item-1", INPUT);

    expect(reviewed).toEqual([]);
  });

  test("leaves the review items to the sync when the sync already canceled the item", async () => {
    const { closeAndCancel, reviewed } = setUp({
      finished: false,
      storedAfterClose: item("canceled"),
      inReviewAfterClose: [],
      closedRunIds: ["run-1"],
    });

    await closeAndCancel("item-1", INPUT);

    expect(reviewed).toEqual([]);
  });

  test("finishes the item as the sync does for a closed pull request, but as a human", async () => {
    const { closeAndCancel, finishes } = setUp();

    await closeAndCancel("item-1", INPUT);

    expect(finishes).toEqual([
      {
        from: "in_review",
        to: "canceled",
        change: {
          at: NOW,
          actor: "human",
          reason: "pr_closed",
          runId: "run-1",
          run: { closeReason: "approach", closeEntry: "screen" },
          withdrawRequests: true,
        },
      },
    ]);
  });

  test("does not retry: no step puts the item back to todo", async () => {
    const { closeAndCancel, finishes } = setUp();

    await closeAndCancel("item-1", INPUT);

    expect(finishes.map((finish) => finish.to)).toEqual(["canceled"]);
  });

  test("cancels an item of the setup kind", async () => {
    const { closeAndCancel } = setUp({
      stored: { ...item("in_review"), kind: "setup" },
    });

    expect(await closeAndCancel("item-1", INPUT)).toEqual({ ok: true });
  });

  test("returns not_found for a missing item", async () => {
    const { closeAndCancel } = setUp({ stored: null });

    expect(await closeAndCancel("item-1", INPUT)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("returns not_closable for an item that is not in review", async () => {
    const { closeAndCancel } = setUp({ stored: item("running") });

    expect(await closeAndCancel("item-1", INPUT)).toEqual({
      ok: false,
      reason: "not_closable",
    });
  });

  test("returns pr_changed when the pull request is not the one confirmed", async () => {
    const { closeAndCancel } = setUp();

    expect(await closeAndCancel("item-1", { ...INPUT, prNumber: 8 })).toEqual({
      ok: false,
      reason: "pr_changed",
    });
  });

  test.each(["merged", "closed"] as const)(
    "answers conflict when the pull request already %s",
    async (state) => {
      const { closeAndCancel } = setUp({ status: { state } });

      expect(await closeAndCancel("item-1", INPUT)).toEqual({
        ok: false,
        reason: "conflict",
      });
    },
  );

  test("closes and removes nothing when the pull request already ended", async () => {
    const { closeAndCancel, steps } = setUp({ status: { state: "closed" } });

    await closeAndCancel("item-1", INPUT);

    expect(steps).toEqual(["state"]);
  });

  test("answers close_failed when the state of the pull request cannot be read", async () => {
    const { closeAndCancel } = setUp({ status: undefined });

    expect(await closeAndCancel("item-1", INPUT)).toEqual({
      ok: false,
      reason: "close_failed",
    });
  });

  test("closes nothing when the state of the pull request cannot be read", async () => {
    const { closeAndCancel, steps } = setUp({ status: undefined });

    await closeAndCancel("item-1", INPUT);

    expect(steps).toEqual(["state"]);
  });

  test("changes nothing when it refuses", async () => {
    const { closeAndCancel, steps } = setUp({ stored: item("running") });

    await closeAndCancel("item-1", INPUT);

    expect(steps).toEqual([]);
  });

  test("answers close_failed when gh cannot close the pull request", async () => {
    const { closeAndCancel } = setUp({
      closeResult: { ok: false, detail: "exit 1", unconfirmed: false },
    });

    expect(await closeAndCancel("item-1", INPUT)).toEqual({
      ok: false,
      reason: "close_failed",
    });
  });

  test("changes nothing when gh cannot close the pull request", async () => {
    const { closeAndCancel, steps } = setUp({
      closeResult: { ok: false, detail: "exit 1", unconfirmed: false },
    });

    await closeAndCancel("item-1", INPUT);

    expect(steps).toEqual(["state", "close acme/web#7"]);
  });

  test("answers close_unconfirmed when gh did not finish", async () => {
    const { closeAndCancel } = setUp({
      closeResult: { ok: false, detail: "timeout", unconfirmed: true },
    });

    expect(await closeAndCancel("item-1", INPUT)).toEqual({
      ok: false,
      reason: "close_unconfirmed",
    });
  });

  describe("when the item was not finished after gh closed the pull request", () => {
    test("records the entry that closed it, without a reason", async () => {
      const { closeAndCancel, updates } = setUp({
        finished: false,
        storedAfterClose: item("running"),
      });

      await closeAndCancel("item-1", { ...INPUT, entry: "mcp" });

      expect(updates).toEqual([
        { id: "run-1", changes: { closeEntry: "mcp" } },
      ]);
    });

    test("answers closed_not_finished", async () => {
      const { closeAndCancel } = setUp({
        finished: false,
        storedAfterClose: item("running"),
      });

      expect(await closeAndCancel("item-1", INPUT)).toEqual({
        ok: false,
        reason: "closed_not_finished",
      });
    });

    test("leaves the worktree to the revision that runs in it", async () => {
      const { closeAndCancel, steps } = setUp({
        finished: false,
        storedAfterClose: item("running"),
      });

      await closeAndCancel("item-1", INPUT);

      expect(steps.some((step) => step.startsWith("remove"))).toBe(false);
    });
  });

  describe("when the sync already canceled the item while gh closed the pull request", () => {
    const sync = {
      finished: false,
      storedAfterClose: item("canceled"),
      closedRunIds: ["run-1"],
    } as const;

    test("succeeds", async () => {
      const { closeAndCancel } = setUp(sync);

      expect(await closeAndCancel("item-1", INPUT)).toEqual({ ok: true });
    });

    test("records the chosen reason", async () => {
      const { closeAndCancel, updates } = setUp(sync);

      await closeAndCancel("item-1", INPUT);

      expect(updates).toEqual([
        {
          id: "run-1",
          changes: { closeReason: "approach", closeEntry: "screen" },
        },
      ]);
    });

    test("records the entry and keeps the reason that is there already", async () => {
      const { closeAndCancel, updates } = setUp({
        ...sync,
        storedReason: "defect",
      });

      await closeAndCancel("item-1", { ...INPUT, entry: "mcp" });

      expect(updates).toEqual([
        { id: "run-1", changes: { closeEntry: "mcp" } },
      ]);
    });

    test("keeps the entry and the reason of the call that was recorded first", async () => {
      const { closeAndCancel, updates } = setUp({
        ...sync,
        storedReason: "defect",
        storedEntry: "screen",
      });

      await closeAndCancel("item-1", { ...INPUT, entry: "mcp" });

      expect(updates).toEqual([]);
    });

    test("leaves the worktree and the branch to the sync, which cleans up after its own finish", async () => {
      const { closeAndCancel, steps } = setUp(sync);

      await closeAndCancel("item-1", INPUT);

      expect(steps.some((step) => step.startsWith("remove"))).toBe(false);
    });

    test("schedules no clean-up either", async () => {
      const { closeAndCancel, scheduled } = setUp({
        ...sync,
        removeError: new Error("busy"),
      });

      await closeAndCancel("item-1", INPUT);

      expect(scheduled).toEqual([]);
    });
  });

  describe("when the worktree cannot be removed", () => {
    const failing = { removeError: new Error("busy") } as const;

    test("still succeeds, because the item is canceled and the pull request closed", async () => {
      const { closeAndCancel } = setUp(failing);

      expect(await closeAndCancel("item-1", INPUT)).toEqual({ ok: true });
    });

    test("schedules the worktree to be cleaned up later, as the sync does", async () => {
      const { closeAndCancel, scheduled } = setUp(failing);

      await closeAndCancel("item-1", INPUT);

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

    test("reports the error", async () => {
      const { closeAndCancel, errors } = setUp(failing);

      await closeAndCancel("item-1", INPUT);

      expect(errors).toEqual([failing.removeError]);
    });
  });
});

describe("createCloseAndCancelWorkItem while a change request waits", () => {
  const OVER_MCP = { ...INPUT, entry: "mcp" } as const;

  test.each<ChangeRequestEntryKind>([
    "screen",
    "conflict",
    "review_comment",
    "review",
    "issue_comment",
  ])("does not let MCP drop a request with %s", async (kind) => {
    const { closeAndCancel, steps } = setUp({ queued: ["delegated", kind] });

    const result = await closeAndCancel("item-1", OVER_MCP);

    expect([result, steps]).toEqual([
      { ok: false, reason: "change_request_waiting" },
      [],
    ]);
  });

  test.each<ChangeRequestEntryKind>([
    "delegated",
    "delegated_conflict",
    "auto_conflict",
    "auto_ci",
    "review_finding",
  ])("lets MCP drop a request made of %s", async (kind) => {
    const { closeAndCancel } = setUp({ queued: [kind] });

    expect(await closeAndCancel("item-1", OVER_MCP)).toEqual({ ok: true });
  });

  test.each(["screen", "phone"] as const)(
    "closes for a person on the %s whatever waits",
    async (entry) => {
      const { closeAndCancel } = setUp({ queued: ["screen"] });

      expect(await closeAndCancel("item-1", { ...INPUT, entry })).toEqual({
        ok: true,
      });
    },
  );

  test("does not close when a request of a person comes while it reads the state", async () => {
    const queued: ChangeRequestEntryKind[] = [];
    const { closeAndCancel, steps } = setUp({
      queued,
      onState: () => {
        queued.push("screen");
      },
    });

    const result = await closeAndCancel("item-1", OVER_MCP);

    expect([result, steps]).toEqual([
      { ok: false, reason: "change_request_waiting" },
      ["state"],
    ]);
  });
});

describe("createCloseAndCancelWorkItem for a pull request that is approved or set to auto-merge", () => {
  const OVER_MCP = { ...INPUT, entry: "mcp" } as const;
  const open = (
    approved: boolean | null,
    autoMerge: boolean | null,
  ): PullRequestStatus => ({
    state: "open",
    mergeable: "mergeable",
    baseRefName: "main",
    headSha: null,
    approved,
    autoMerge,
  });

  test.each([
    ["it is approved", open(true, false), "pull_request_approved"],
    ["it is set to auto-merge", open(false, true), "auto_merge_enabled"],
    ["its approval cannot be read", open(null, false), "close_failed"],
    ["its auto-merge cannot be read", open(false, null), "close_failed"],
  ] as const)(
    "does not let MCP close it when %s",
    async (_case, status, reason) => {
      const { closeAndCancel, steps } = setUp({ status });

      const result = await closeAndCancel("item-1", OVER_MCP);

      expect([result, steps]).toEqual([{ ok: false, reason }, ["state"]]);
    },
  );

  test.each(["screen", "phone"] as const)(
    "closes an approved one with auto-merge for a person on the %s",
    async (entry) => {
      const { closeAndCancel } = setUp({ status: open(true, true) });

      expect(await closeAndCancel("item-1", { ...INPUT, entry })).toEqual({
        ok: true,
      });
    },
  );

  test("closes for a person when the approval cannot be read", async () => {
    const { closeAndCancel } = setUp({ status: open(null, null) });

    expect(await closeAndCancel("item-1", INPUT)).toEqual({ ok: true });
  });
});
