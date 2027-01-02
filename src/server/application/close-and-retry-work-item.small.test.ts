import { describe, expect, test } from "bun:test";

import { createCloseAndRetryWorkItem } from "@/server/application/close-and-retry-work-item";
import type {
  PullRequestHost,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import type {
  InReviewRun,
  RunChanges,
} from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { RetryWorkItem } from "@/server/application/retry-work-item";
import type { CloseReason } from "@/server/domain/run";
import type {
  WorkItem,
  WorkItemKind,
  WorkItemStatus,
} from "@/server/domain/work-item";

const NOW = new Date("2026-12-09T09:00:00.000Z");

function item(
  status: WorkItemStatus,
  kind: WorkItemKind = "feature",
): WorkItem {
  return {
    id: "item-1",
    source: "ui",
    number: 12,
    title: "Add search",
    kind,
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
  /** PR を閉じた後に読むタスク。省くと `stored` のまま。 */
  readonly storedAfterClose?: WorkItem | null;
  /** 確認待ちの実行。最初の読みと、状態を読んだ後の読み直し。 */
  readonly inReview?: readonly InReviewRun[];
  /** PR の状態を読んだ後の読み直しで見える、確認待ちの実行。省くと `inReview` のまま。 */
  readonly inReviewAfterState?: readonly InReviewRun[];
  /** PR を閉じた後に見える、確認待ちの実行。省くと `inReview` のまま。 */
  readonly inReviewAfterClose?: readonly InReviewRun[];
  readonly status?: PullRequestStatus | undefined;
  readonly closeResult?: Awaited<ReturnType<PullRequestHost["close"]>>;
  /** 状態を移せたか。 */
  readonly finished?: boolean;
  /** 状態の履歴が、PR を閉じたと残している実行の ID。 */
  readonly closedRunIds?: readonly string[];
  /** 実行が持っている、閉じた理由。 */
  readonly storedCloseReason?: CloseReason | null;
  readonly retryResult?: Awaited<ReturnType<RetryWorkItem>>;
  readonly retryError?: Error;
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
  const errors: unknown[] = [];
  const retriedFrom: Parameters<RetryWorkItem>[1][] = [];
  // 読む値は、どこまで進んだかで変わる。状態を読んだ後と、閉じた後に、ほかの処理が動いた場合を作る。
  let phase: "start" | "stated" | "closed" = "start";
  const reviewed: string[] = [];
  const closeAndRetry = createCloseAndRetryWorkItem({
    // レビューのタスクを終わらせる決めは、別のユースケースが持つ。ここでは、何を渡して呼ぶかだけを記録する。
    finishReviews: (origin, state) => {
      reviewed.push(`${origin.workItemId} ${state}`);
    },
    workItems: {
      findById: (id) => {
        const current =
          phase === "closed" && "storedAfterClose" in options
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
      listInReview: () => {
        if (phase === "stated") return options.inReviewAfterState ?? inReview;
        if (phase === "closed") return options.inReviewAfterClose ?? inReview;
        return inReview;
      },
      closedPullRequestRunIds: () => new Set(options.closedRunIds ?? []),
      findById: (id) => {
        const found = [...inReview, run(id)].find((r) => r.id === id);
        return found === undefined
          ? undefined
          : { ...found, closeReason: options.storedCloseReason ?? null };
      },
      update: (id, changes) => {
        steps.push("update run");
        updates.push({ id, changes });
        return true;
      },
    },
    hold: { active: () => options.hold?.active === true },
    changeRequests: { findQueued: () => undefined },
    pullRequests: {
      state: async () => {
        steps.push("state");
        options.onState?.();
        phase = "stated";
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
        phase = "closed";
        return options.closeResult ?? { ok: true, detail: "" };
      },
    },
    retry: async (id, entry) => {
      steps.push(`retry ${id}`);
      retriedFrom.push(entry);
      if (options.retryError !== undefined) throw options.retryError;
      return options.retryResult ?? { ok: true };
    },
    clock: { now: () => NOW },
    onError: (error) => {
      errors.push(error);
    },
  });
  return {
    closeAndRetry,
    steps,
    finishes,
    updates,
    reviewed,
    errors,
    retriedFrom,
  };
}

const CLOSE_REFUSED = {
  ok: false,
  detail: "gh pr close failed (exit 1)",
  unconfirmed: false,
} as const;

const CLOSE_UNCONFIRMED = {
  ok: false,
  detail: "gh pr close could not run or did not finish",
  unconfirmed: true,
} as const;

const INPUT = {
  closeReason: "approach",
  prNumber: 7,
  entry: "screen",
} as const;

describe("createCloseAndRetryWorkItem while the factory holds new work", () => {
  test("refuses with factory_held", async () => {
    const { closeAndRetry } = setUp({ hold: { active: true } });

    expect(await closeAndRetry("item-1", INPUT)).toEqual({
      ok: false,
      reason: "factory_held",
    });
  });

  test("runs nothing, and does not retry", async () => {
    const { closeAndRetry, steps } = setUp({ hold: { active: true } });

    await closeAndRetry("item-1", INPUT);

    expect(steps).toEqual([]);
  });

  test("does not close the pull request when the hold begins while it reads the state", async () => {
    const hold = { active: false };
    const { closeAndRetry, steps } = setUp({
      hold,
      onState: () => {
        hold.active = true;
      },
    });

    await closeAndRetry("item-1", INPUT);

    expect(steps).toEqual(["state"]);
  });

  test("retries once the hold is over", async () => {
    const hold = { active: true };
    const { closeAndRetry } = setUp({ hold });
    await closeAndRetry("item-1", INPUT);
    hold.active = false;

    expect(await closeAndRetry("item-1", INPUT)).toEqual({ ok: true });
  });
});

describe("createCloseAndRetryWorkItem", () => {
  test("succeeds for an item in review", async () => {
    const { closeAndRetry } = setUp();

    expect(await closeAndRetry("item-1", INPUT)).toEqual({ ok: true });
  });

  test("checks the pull request, closes it, finishes the item and retries, in this order", async () => {
    const { closeAndRetry, steps } = setUp();

    await closeAndRetry("item-1", INPUT);

    expect(steps).toEqual([
      "state",
      "close acme/web#7",
      "finish",
      "retry item-1",
    ]);
  });

  test("hands the closed pull request to the finish of its review items", async () => {
    const { closeAndRetry, reviewed } = setUp();

    await closeAndRetry("item-1", INPUT);

    expect(reviewed).toEqual(["item-1 closed"]);
  });

  test("leaves the review items alone when gh cannot close the pull request", async () => {
    const { closeAndRetry, reviewed } = setUp({ closeResult: CLOSE_REFUSED });

    await closeAndRetry("item-1", INPUT);

    expect(reviewed).toEqual([]);
  });

  test("leaves the review items alone when the item was not finished after gh closed the pull request", async () => {
    const { closeAndRetry, reviewed } = setUp({
      finished: false,
      storedAfterClose: item("running"),
    });

    await closeAndRetry("item-1", INPUT);

    expect(reviewed).toEqual([]);
  });

  test("leaves the review items to the sync when the sync already canceled the item", async () => {
    const { closeAndRetry, reviewed } = setUp({
      finished: false,
      storedAfterClose: item("canceled"),
      inReviewAfterClose: [],
      closedRunIds: ["run-1"],
    });

    await closeAndRetry("item-1", INPUT);

    expect(reviewed).toEqual([]);
  });

  test("finishes the item as the sync does for a closed pull request, but as a human", async () => {
    const { closeAndRetry, finishes } = setUp();

    await closeAndRetry("item-1", INPUT);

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

  test("retries an item of the setup kind as the retry does", async () => {
    const { closeAndRetry, steps } = setUp({
      stored: item("in_review", "setup"),
    });

    await closeAndRetry("item-1", INPUT);

    expect(steps).toContain("retry item-1");
  });

  // MCP からのやり直しは、作業の流れを選び直させない。閉じる操作から入っても、同じである。
  test.each([
    ["screen", "human"],
    ["phone", "human"],
    ["mcp", "mcp"],
  ] as const)("retries an item closed from %s as %s", async (entry, as) => {
    const { closeAndRetry, retriedFrom } = setUp();

    await closeAndRetry("item-1", { ...INPUT, entry });

    expect(retriedFrom).toEqual([as]);
  });

  test("returns not_found for a missing item", async () => {
    const { closeAndRetry } = setUp({ stored: null });

    expect(await closeAndRetry("item-1", INPUT)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each([
    "todo",
    "on_hold",
    "running",
    "paused",
    "failed",
    "canceled",
    "done",
  ] satisfies WorkItemStatus[])(
    "refuses an item that is %s",
    async (status) => {
      const { closeAndRetry } = setUp({ stored: item(status) });

      expect(await closeAndRetry("item-1", INPUT)).toEqual({
        ok: false,
        reason: "not_closable",
      });
    },
  );

  test("refuses an item in review without a run that made the pull request", async () => {
    const { closeAndRetry } = setUp({ inReview: [] });

    expect(await closeAndRetry("item-1", INPUT)).toEqual({
      ok: false,
      reason: "not_closable",
    });
  });

  test("refuses a run without a pull request number", async () => {
    const { closeAndRetry } = setUp({ inReview: [run("run-1", null)] });

    expect(await closeAndRetry("item-1", INPUT)).toEqual({
      ok: false,
      reason: "not_closable",
    });
  });

  test("changes nothing when it refuses", async () => {
    const { closeAndRetry, steps } = setUp({ stored: item("running") });

    await closeAndRetry("item-1", INPUT);

    expect(steps).toEqual([]);
  });

  test.each(["merged", "closed"] satisfies PullRequestStatus["state"][])(
    "answers conflict when the pull request is already %s",
    async (state) => {
      const { closeAndRetry } = setUp({ status: { state } });

      expect(await closeAndRetry("item-1", INPUT)).toEqual({
        ok: false,
        reason: "conflict",
      });
    },
  );

  test("does not close or finish anything when the pull request already ended", async () => {
    const { closeAndRetry, steps } = setUp({ status: { state: "merged" } });

    await closeAndRetry("item-1", INPUT);

    expect(steps).toEqual(["state"]);
  });

  test("fails when the state of the pull request cannot be read", async () => {
    const { closeAndRetry } = setUp({ status: undefined });

    expect(await closeAndRetry("item-1", INPUT)).toEqual({
      ok: false,
      reason: "close_failed",
    });
  });

  test("closes nothing when the state of the pull request cannot be read", async () => {
    const { closeAndRetry, steps } = setUp({ status: undefined });

    await closeAndRetry("item-1", INPUT);

    expect(steps).toEqual(["state"]);
  });

  test("fails when gh cannot close the pull request", async () => {
    const { closeAndRetry } = setUp({
      closeResult: CLOSE_REFUSED,
    });

    expect(await closeAndRetry("item-1", INPUT)).toEqual({
      ok: false,
      reason: "close_failed",
    });
  });

  test("changes nothing when gh cannot close the pull request", async () => {
    const { closeAndRetry, steps } = setUp({
      closeResult: CLOSE_REFUSED,
    });

    await closeAndRetry("item-1", INPUT);

    expect(steps).toEqual(["state", "close acme/web#7"]);
  });

  test("reports why gh could not close the pull request", async () => {
    const { closeAndRetry, errors } = setUp({
      closeResult: CLOSE_REFUSED,
    });

    await closeAndRetry("item-1", INPUT);

    expect(errors).toEqual([
      new Error(
        "Failed to close pull request #7 of item item-1: gh pr close failed (exit 1)",
      ),
    ]);
  });

  test("answers close_unconfirmed when gh did not finish", async () => {
    const { closeAndRetry } = setUp({ closeResult: CLOSE_UNCONFIRMED });

    expect(await closeAndRetry("item-1", INPUT)).toEqual({
      ok: false,
      reason: "close_unconfirmed",
    });
  });

  test("finishes nothing when gh did not finish", async () => {
    const { closeAndRetry, steps } = setUp({ closeResult: CLOSE_UNCONFIRMED });

    await closeAndRetry("item-1", INPUT);

    expect(steps).toEqual(["state", "close acme/web#7"]);
  });

  test("reports why gh did not finish", async () => {
    const { closeAndRetry, errors } = setUp({ closeResult: CLOSE_UNCONFIRMED });

    await closeAndRetry("item-1", INPUT);

    expect(errors).toEqual([
      new Error(
        "Failed to close pull request #7 of item item-1: gh pr close could not run or did not finish",
      ),
    ]);
  });

  describe("when the pull request is not the one the human confirmed", () => {
    test("answers pr_changed", async () => {
      const { closeAndRetry } = setUp();

      expect(await closeAndRetry("item-1", { ...INPUT, prNumber: 6 })).toEqual({
        ok: false,
        reason: "pr_changed",
      });
    });

    test("does not call GitHub", async () => {
      const { closeAndRetry, steps } = setUp();

      await closeAndRetry("item-1", { ...INPUT, prNumber: 6 });

      expect(steps).toEqual([]);
    });

    test("answers not_closable first when the item is not in review", async () => {
      const { closeAndRetry } = setUp({ stored: item("running") });

      expect(await closeAndRetry("item-1", { ...INPUT, prNumber: 6 })).toEqual({
        ok: false,
        reason: "not_closable",
      });
    });
  });

  describe("when the item moved while gh read the state of the pull request", () => {
    // 並んでいた修正依頼が自動で始まり、タスクが確認待ちを離れる。
    test("answers conflict when a revision started", async () => {
      const { closeAndRetry } = setUp({ inReviewAfterState: [] });

      expect(await closeAndRetry("item-1", INPUT)).toEqual({
        ok: false,
        reason: "conflict",
      });
    });

    test("does not close the pull request under the revision", async () => {
      const { closeAndRetry, steps } = setUp({ inReviewAfterState: [] });

      await closeAndRetry("item-1", INPUT);

      expect(steps).toEqual(["state"]);
    });

    test("does not close the pull request when another run made it meanwhile", async () => {
      const { closeAndRetry, steps } = setUp({
        inReviewAfterState: [run("run-3")],
      });

      await closeAndRetry("item-1", INPUT);

      expect(steps).toEqual(["state"]);
    });
  });

  describe("when the sync already canceled the item while gh closed the pull request", () => {
    const syncCanceled = {
      storedAfterClose: item("canceled"),
      inReviewAfterClose: [],
      closedRunIds: ["run-1"],
    } as const;

    test("records the chosen reason on the run that made the pull request", async () => {
      const { closeAndRetry, updates } = setUp(syncCanceled);

      await closeAndRetry("item-1", INPUT);

      expect(updates).toEqual([
        {
          id: "run-1",
          changes: { closeReason: "approach", closeEntry: "screen" },
        },
      ]);
    });

    test("carries on to the retry", async () => {
      const { closeAndRetry, steps } = setUp(syncCanceled);

      await closeAndRetry("item-1", INPUT);

      expect(steps).toEqual([
        "state",
        "close acme/web#7",
        "update run",
        "retry item-1",
      ]);
    });

    test("succeeds when the retry does", async () => {
      const { closeAndRetry } = setUp(syncCanceled);

      expect(await closeAndRetry("item-1", INPUT)).toEqual({ ok: true });
    });

    test("does not overwrite a reason already chosen", async () => {
      const { closeAndRetry, updates } = setUp({
        ...syncCanceled,
        storedCloseReason: "defect",
      });

      await closeAndRetry("item-1", INPUT);

      expect(updates).toEqual([
        { id: "run-1", changes: { closeEntry: "screen" } },
      ]);
    });

    test("still retries when a reason was already chosen", async () => {
      const { closeAndRetry, steps } = setUp({
        ...syncCanceled,
        storedCloseReason: "defect",
      });

      await closeAndRetry("item-1", INPUT);

      expect(steps).toContain("retry item-1");
    });

    test("answers not_retryable when the retry refuses", async () => {
      const { closeAndRetry } = setUp({
        ...syncCanceled,
        retryResult: { ok: false, reason: "not_retryable" },
      });

      expect(await closeAndRetry("item-1", INPUT)).toEqual({
        ok: false,
        reason: "not_retryable",
      });
    });

    test("answers not_retryable when the retry refuses an item split into children", async () => {
      const { closeAndRetry } = setUp({
        ...syncCanceled,
        retryResult: { ok: false, reason: "split_not_retryable" },
      });

      expect(await closeAndRetry("item-1", INPUT)).toEqual({
        ok: false,
        reason: "not_retryable",
      });
    });

    test("answers not_retryable when the retry throws", async () => {
      const { closeAndRetry } = setUp({
        ...syncCanceled,
        retryError: new Error("locked"),
      });

      expect(await closeAndRetry("item-1", INPUT)).toEqual({
        ok: false,
        reason: "not_retryable",
      });
    });

    test("does not finish the item again", async () => {
      const { closeAndRetry, finishes } = setUp(syncCanceled);

      await closeAndRetry("item-1", INPUT);

      expect(finishes).toEqual([]);
    });
  });

  describe("when the item was not finished after gh closed the pull request", () => {
    // 修正の実行が始まって、タスクが進行中か一時停止になっている。
    const revising = {
      storedAfterClose: item("running"),
      inReviewAfterClose: [],
    } as const;

    test.each([
      ["a started revision (running)", revising],
      [
        "a paused revision",
        { storedAfterClose: item("paused"), inReviewAfterClose: [] },
      ],
      [
        "an item canceled by someone else, not by the pull request",
        {
          storedAfterClose: item("canceled"),
          inReviewAfterClose: [],
          closedRunIds: ["run-0"],
        },
      ],
      [
        "an item that is no longer there",
        { storedAfterClose: null, inReviewAfterClose: [] },
      ],
      [
        "another pull request run in review",
        { inReviewAfterClose: [run("run-3")] },
      ],
      [
        "a finish that lost while the item was still in review",
        { finished: false },
      ],
    ] satisfies [string, Options][])(
      "answers closed_not_finished for %s",
      async (_case, options) => {
        const { closeAndRetry } = setUp(options);

        expect(await closeAndRetry("item-1", INPUT)).toEqual({
          ok: false,
          reason: "closed_not_finished",
        });
      },
    );

    test("records only the entry and does not retry", async () => {
      const { closeAndRetry, steps } = setUp(revising);

      await closeAndRetry("item-1", INPUT);

      expect(steps).toEqual(["state", "close acme/web#7", "update run"]);
    });

    test("does not finish the item after a pull request of another run", async () => {
      const { closeAndRetry, finishes } = setUp({
        inReviewAfterClose: [run("run-3")],
      });

      await closeAndRetry("item-1", INPUT);

      expect(finishes).toEqual([]);
    });
  });

  describe("when the retry fails after the item was finished", () => {
    test("answers not_retryable when the retry refuses", async () => {
      const { closeAndRetry } = setUp({
        retryResult: { ok: false, reason: "not_retryable" },
      });

      expect(await closeAndRetry("item-1", INPUT)).toEqual({
        ok: false,
        reason: "not_retryable",
      });
    });

    test("answers not_retryable when the retry throws", async () => {
      const { closeAndRetry } = setUp({ retryError: new Error("locked") });

      expect(await closeAndRetry("item-1", INPUT)).toEqual({
        ok: false,
        reason: "not_retryable",
      });
    });

    test("reports the error the retry threw", async () => {
      const error = new Error("locked");
      const { closeAndRetry, errors } = setUp({ retryError: error });

      await closeAndRetry("item-1", INPUT);

      expect(errors).toEqual([error]);
    });

    test("leaves the item finished with its reason", async () => {
      const { closeAndRetry, finishes } = setUp({
        retryError: new Error("locked"),
      });

      await closeAndRetry("item-1", INPUT);

      expect(finishes.map((finish) => finish.to)).toEqual(["canceled"]);
    });

    test("answers not_found when the retry finds no item", async () => {
      const { closeAndRetry } = setUp({
        retryResult: { ok: false, reason: "not_found" },
      });

      expect(await closeAndRetry("item-1", INPUT)).toEqual({
        ok: false,
        reason: "not_found",
      });
    });
  });
});
