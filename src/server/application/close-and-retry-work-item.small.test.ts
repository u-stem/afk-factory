import { describe, expect, test } from "bun:test";

import { createCloseAndRetryWorkItem } from "@/server/application/close-and-retry-work-item";
import type { PullRequestState } from "@/server/application/ports/pull-request-host";
import type { InReviewRun } from "@/server/application/ports/run-repository";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import type { RetryWorkItem } from "@/server/application/retry-work-item";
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
    closeReason: null,
    humanCommitCount: null,
    originRunId: null,
    baseSha: null,
    workItemKind: "feature",
  };
}

type Options = {
  /** null なら項目がない。 */
  readonly stored?: WorkItem | null;
  /** 順に読む、確認待ちの実行。使い切ったら、最後の値を返す。 */
  readonly inReview?: readonly (readonly InReviewRun[])[];
  readonly state?: PullRequestState | undefined;
  readonly closeResult?: { ok: boolean; detail: string };
  /** 状態を移せたか。 */
  readonly finished?: boolean;
  readonly retryResult?: Awaited<ReturnType<RetryWorkItem>>;
  readonly retryError?: Error;
};

// 偽の ports で組み立て、呼び出しを順に記録する。
function setUp(options: Options = {}) {
  const { stored = item("in_review"), inReview = [[run("run-1")]] } = options;
  const steps: string[] = [];
  const finishes: { from: string; to: string; change: StatusChange }[] = [];
  const errors: unknown[] = [];
  let reads = 0;
  const closeAndRetry = createCloseAndRetryWorkItem({
    workItems: {
      findById: (id) => (stored?.id === id ? stored : undefined),
      finish: (_id, from, to, change) => {
        steps.push("finish");
        finishes.push({ from, to, change });
        return options.finished ?? true;
      },
    },
    runs: {
      listInReview: () => {
        const read = inReview[Math.min(reads, inReview.length - 1)] ?? [];
        reads += 1;
        return read;
      },
    },
    pullRequests: {
      state: async () => {
        steps.push("state");
        return "state" in options ? options.state : "open";
      },
      close: async (input) => {
        steps.push(`close ${input.fullName}#${input.number}`);
        return options.closeResult ?? { ok: true, detail: "" };
      },
    },
    retry: async (id) => {
      steps.push(`retry ${id}`);
      if (options.retryError !== undefined) throw options.retryError;
      return options.retryResult ?? { ok: true };
    },
    clock: { now: () => NOW },
    onError: (error) => {
      errors.push(error);
    },
  });
  return { closeAndRetry, steps, finishes, errors };
}

const INPUT = { closeReason: "approach" } as const;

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
          run: { closeReason: "approach" },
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
    const { closeAndRetry } = setUp({ inReview: [[]] });

    expect(await closeAndRetry("item-1", INPUT)).toEqual({
      ok: false,
      reason: "not_closable",
    });
  });

  test("refuses a run without a pull request number", async () => {
    const { closeAndRetry } = setUp({ inReview: [[run("run-1", null)]] });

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

  test.each(["merged", "closed"] satisfies PullRequestState[])(
    "answers conflict when the pull request is already %s",
    async (state) => {
      const { closeAndRetry } = setUp({ state });

      expect(await closeAndRetry("item-1", INPUT)).toEqual({
        ok: false,
        reason: "conflict",
      });
    },
  );

  test("does not close or finish anything when the pull request already ended", async () => {
    const { closeAndRetry, steps } = setUp({ state: "merged" });

    await closeAndRetry("item-1", INPUT);

    expect(steps).toEqual(["state"]);
  });

  test("fails when the state of the pull request cannot be read", async () => {
    const { closeAndRetry } = setUp({ state: undefined });

    expect(await closeAndRetry("item-1", INPUT)).toEqual({
      ok: false,
      reason: "close_failed",
    });
  });

  test("closes nothing when the state of the pull request cannot be read", async () => {
    const { closeAndRetry, steps } = setUp({ state: undefined });

    await closeAndRetry("item-1", INPUT);

    expect(steps).toEqual(["state"]);
  });

  test("fails when gh cannot close the pull request", async () => {
    const { closeAndRetry } = setUp({
      closeResult: { ok: false, detail: "gh pr close failed (exit 1)" },
    });

    expect(await closeAndRetry("item-1", INPUT)).toEqual({
      ok: false,
      reason: "close_failed",
    });
  });

  test("changes nothing when gh cannot close the pull request", async () => {
    const { closeAndRetry, steps } = setUp({
      closeResult: { ok: false, detail: "gh pr close failed (exit 1)" },
    });

    await closeAndRetry("item-1", INPUT);

    expect(steps).toEqual(["state", "close acme/web#7"]);
  });

  test("reports why gh could not close the pull request", async () => {
    const { closeAndRetry, errors } = setUp({
      closeResult: { ok: false, detail: "gh pr close failed (exit 1)" },
    });

    await closeAndRetry("item-1", INPUT);

    expect(errors).toEqual([
      new Error(
        "Failed to close pull request #7 of item item-1: gh pr close failed (exit 1)",
      ),
    ]);
  });

  describe("when the item moved while gh was closing the pull request", () => {
    test("answers conflict when the sync finished the item first", async () => {
      const { closeAndRetry } = setUp({ finished: false });

      expect(await closeAndRetry("item-1", INPUT)).toEqual({
        ok: false,
        reason: "conflict",
      });
    });

    test("does not retry when the sync finished the item first", async () => {
      const { closeAndRetry, steps } = setUp({ finished: false });

      await closeAndRetry("item-1", INPUT);

      expect(steps).not.toContain("retry item-1");
    });

    test("answers conflict when the pull request is no longer the one it closed", async () => {
      const { closeAndRetry } = setUp({
        inReview: [[run("run-1")], [run("run-3")]],
      });

      expect(await closeAndRetry("item-1", INPUT)).toEqual({
        ok: false,
        reason: "conflict",
      });
    });

    test("answers conflict when the item left the review", async () => {
      const { closeAndRetry } = setUp({ inReview: [[run("run-1")], []] });

      expect(await closeAndRetry("item-1", INPUT)).toEqual({
        ok: false,
        reason: "conflict",
      });
    });

    test("does not finish the item when the pull request is no longer the one it closed", async () => {
      const { closeAndRetry, finishes } = setUp({
        inReview: [[run("run-1")], [run("run-3")]],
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
