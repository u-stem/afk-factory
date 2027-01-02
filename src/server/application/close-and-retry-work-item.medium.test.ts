import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import {
  type CloseAndRetryWorkItem,
  createCloseAndRetryWorkItem,
} from "@/server/application/close-and-retry-work-item";
import type { PullRequestStatus } from "@/server/application/ports/pull-request-host";
import { createPullRequestCi } from "@/server/application/pull-request-ci";
import { createPullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { answerAllWith } from "@/server/application/pull-request-states.test-support";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createRetryWorkItem } from "@/server/application/retry-work-item";
import { createRunControl } from "@/server/application/run-control";
import { createSyncPullRequests } from "@/server/application/sync-pull-requests";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteInputRequestRepository } from "@/server/infrastructure/db/sqlite-input-request-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { createSqliteWorkItemSplitRepository } from "@/server/infrastructure/db/sqlite-work-item-split-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

// 保存先は本物(SQLite)、GitHub と git は偽で、PR を閉じてやり直す流れを通す。
// 閉じた理由、履歴、片付けが、段ごとに失敗したときも、期待どおりに残るかを確かめる。
// 同じタスクを、PR の取り込みと同時に終えようとしたときの、順番ごとの結果も確かめる。

const AT = new Date("2026-12-09T09:00:00.000Z");
const CLOSED_AT = new Date("2026-12-09T10:00:00.000Z");
const START = "a".repeat(40);
const PR_URL = "https://github.com/acme/web/pull/7";

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// PR を作った実行 run-1 を持つ、確認待ちのタスク item-a。依頼 request-1 が並んでいる。
function inReview() {
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  items.add({
    id: "item-a",
    source: "ui",
    title: "Title",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "in_review",
    createdAt: AT,
    updatedAt: AT,
  });
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-a",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: AT,
  });
  runs.update("run-1", {
    result: "succeeded",
    startSha: START,
    prNumber: 7,
    prUrl: PR_URL,
  });
  createSqliteChangeRequestRepository(db).add({
    id: "request-1",
    workItemId: "item-a",
    originRunId: "run-1",
    entries: [
      {
        id: "entry-1",
        kind: "screen",
        github: null,
        body: "Rename the helper.",
      },
    ],
    requestedAt: AT,
  });
  return { items, runs };
}

// 開いている PR は、衝突していないものとして答える。
function statusOf(state: PullRequestStatus["state"]): PullRequestStatus {
  return state === "open"
    ? {
        state,
        mergeable: "mergeable",
        baseRefName: "main",
        headSha: null,
        approved: false,
        autoMerge: false,
      }
    : { state };
}

// PR の取り込みを作る関数。`syncState` を、取り込みが読む PR の状態として返す。
type SyncWith = (
  syncState: PullRequestStatus["state"],
  beforeAnswer?: () => Promise<void>,
) => () => Promise<void>;

type Setup = {
  /** gh が PR を閉じる呼び出しの途中で、起きること。取り込みを作る関数を受ける。 */
  readonly whileClosing?: (syncWith: SyncWith) => Promise<void>;
  /** gh が PR の状態を読む呼び出しの途中で、起きること。 */
  readonly whileReadingState?: () => void;
  /** GitHub が答える PR の状態。 */
  readonly state?: PullRequestStatus["state"];
  /** gh が PR を閉じるのに失敗するか。 */
  readonly closeFails?: boolean;
  /** worktree を消すと投げる例外。 */
  readonly removeError?: Error;
};

// 本物の保存先と、偽の GitHub と git で、閉じてやり直すと、PR の取り込みを組み立てる。
// 偽の GitHub の呼び出しと、worktree を消した場所は、`log` に順に残る。
function build(setup: Setup = {}) {
  const log: string[] = [];
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  const control = createRunControl();
  const git = {
    removeWorktree: async (_fullName: string, path: string, branch: string) => {
      log.push(`remove ${path} ${branch}`);
      if (setup.removeError !== undefined) throw setup.removeError;
    },
  };
  const retry = createRetryWorkItem({
    documentApprovalDelegated: () => false,
    resultAnswersDelegated: () => false,
    workItems: items,
    splits: createSqliteWorkItemSplitRepository(db),
    runs,
    inputRequests: createSqliteInputRequestRepository(db),
    git,
    cleanups: { take: () => undefined, schedule: () => undefined },
    control,
    dirs: { runs: "/data/runs" },
    clock: { now: () => CLOSED_AT },
  });
  const closeAndRetry: CloseAndRetryWorkItem = createCloseAndRetryWorkItem({
    changeRequests: createSqliteChangeRequestRepository(db),
    hold: { active: () => false },
    finishReviews: () => undefined,
    workItems: items,
    runs,
    pullRequests: {
      state: async () => {
        await Promise.resolve();
        setup.whileReadingState?.();
        return statusOf(setup.state ?? "open");
      },
      close: async () => {
        log.push("close");
        await setup.whileClosing?.(syncWith);
        return setup.closeFails === true
          ? {
              ok: false,
              detail: "gh pr close failed (exit 1)",
              unconfirmed: false,
            }
          : { ok: true, detail: "" };
      },
    },
    retry,
    clock: { now: () => CLOSED_AT },
    onError: (error) => {
      log.push(`error ${error instanceof Error ? error.message : "?"}`);
    },
  });
  const syncWith: SyncWith = (syncState, beforeAnswer) =>
    createSyncPullRequests({
      recordCi: () => {},
      backoff: createQueryBackoff(),
      finishReviews: () => undefined,
      runs,
      control,
      workItems: items,
      configs: { forget: () => undefined },
      blocks: { clearConfig: () => undefined },
      onMayStart: () => undefined,
      conflicts: createPullRequestConflicts(),
      ci: createPullRequestCi(() => 0),
      autoResolution: () => false,
      pullRequests: {
        states: answerAllWith(async () => {
          await beforeAnswer?.();
          return statusOf(syncState);
        }),
      },
      git: {
        pullRequestCommits: async () => ({ ok: true, commits: [] }),
        removeWorktree: git.removeWorktree,
      },
      gitTurn: (task) => task(),
      cleanups: { schedule: () => undefined },
      clock: { now: () => CLOSED_AT },
      dirs: { runs: "/data/runs" },
      log: () => undefined,
      onError: () => undefined,
    });
  return { closeAndRetry, syncWith, log, items, runs };
}

function historyOf(reason: string) {
  return db.values(
    sql`SELECT from_status, to_status, run_id, actor FROM work_item_status_changes WHERE reason = ${reason}`,
  );
}

const REMOVED = "remove /data/runs/run-1/worktree feature/afk-1";

describe("closing a pull request and starting over", () => {
  test("puts the item back to todo", async () => {
    const { closeAndRetry, items } = build();
    inReview();

    await closeAndRetry("item-a", {
      closeReason: "approach",
      prNumber: 7,
      entry: "screen",
    });

    expect(items.findById("item-a")?.status).toBe("todo");
  });

  test("records the close reason on the run that made the pull request", async () => {
    const { closeAndRetry, runs } = build();
    inReview();

    await closeAndRetry("item-a", {
      closeReason: "approach",
      prNumber: 7,
      entry: "screen",
    });

    expect(runs.findById("run-1")?.closeReason).toBe("approach");
  });

  test("lets the pull request count as one closed by a human", async () => {
    const { closeAndRetry, runs } = build();
    inReview();

    await closeAndRetry("item-a", {
      closeReason: "approach",
      prNumber: 7,
      entry: "screen",
    });

    expect(runs.closedPullRequestRunIds("item-a")).toEqual(new Set(["run-1"]));
  });

  test("records the end of the pull request against the run, by a human", async () => {
    const { closeAndRetry } = build();
    inReview();

    await closeAndRetry("item-a", {
      closeReason: "approach",
      prNumber: 7,
      entry: "screen",
    });

    expect(historyOf("pr_closed")).toEqual([
      ["in_review", "canceled", "run-1", "human"],
    ]);
  });

  test("records the retry after the end of the pull request", async () => {
    const { closeAndRetry } = build();
    inReview();

    await closeAndRetry("item-a", {
      closeReason: "approach",
      prNumber: 7,
      entry: "screen",
    });

    expect(historyOf("retry")).toEqual([["canceled", "todo", null, "human"]]);
  });

  test("withdraws the queued change request", async () => {
    const { closeAndRetry } = build();
    inReview();

    await closeAndRetry("item-a", {
      closeReason: "approach",
      prNumber: 7,
      entry: "screen",
    });

    expect(
      createSqliteChangeRequestRepository(db).findQueued("item-a"),
    ).toBeUndefined();
  });

  test("closes the pull request before it removes the worktree", async () => {
    const { closeAndRetry, log } = build();
    inReview();

    await closeAndRetry("item-a", {
      closeReason: "approach",
      prNumber: 7,
      entry: "screen",
    });

    expect(log).toEqual(["close", REMOVED]);
  });

  describe("when gh cannot close the pull request", () => {
    test("leaves the item in review", async () => {
      const { closeAndRetry, items } = build({ closeFails: true });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "approach",
        prNumber: 7,
        entry: "screen",
      });

      expect(items.findById("item-a")?.status).toBe("in_review");
    });

    test("records no close reason", async () => {
      const { closeAndRetry, runs } = build({ closeFails: true });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "approach",
        prNumber: 7,
        entry: "screen",
      });

      expect(runs.findById("run-1")?.closeReason).toBeNull();
    });

    test("keeps the worktree and the queued change request", async () => {
      const { closeAndRetry, log } = build({ closeFails: true });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "approach",
        prNumber: 7,
        entry: "screen",
      });

      expect([
        log.includes(REMOVED),
        createSqliteChangeRequestRepository(db).findQueued("item-a")?.id,
      ]).toEqual([false, "request-1"]);
    });
  });

  describe("when the worktree cannot be removed", () => {
    test("leaves the item canceled", async () => {
      const { closeAndRetry, items } = build({
        removeError: new Error("busy"),
      });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "defect",
        prNumber: 7,
        entry: "screen",
      });

      expect(items.findById("item-a")?.status).toBe("canceled");
    });

    test("keeps the close reason", async () => {
      const { closeAndRetry, runs } = build({ removeError: new Error("busy") });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "defect",
        prNumber: 7,
        entry: "screen",
      });

      expect(runs.findById("run-1")?.closeReason).toBe("defect");
    });

    test("tells the caller that the retry failed", async () => {
      const { closeAndRetry } = build({ removeError: new Error("busy") });
      inReview();

      expect(
        await closeAndRetry("item-a", {
          closeReason: "defect",
          prNumber: 7,
          entry: "screen",
        }),
      ).toEqual({
        ok: false,
        reason: "not_retryable",
      });
    });

    test("lets the ordinary retry go on afterwards", async () => {
      const { closeAndRetry, items } = build({
        removeError: new Error("busy"),
      });
      inReview();
      await closeAndRetry("item-a", {
        closeReason: "defect",
        prNumber: 7,
        entry: "screen",
      });
      const retry = createRetryWorkItem({
        documentApprovalDelegated: () => false,
        resultAnswersDelegated: () => false,
        workItems: items,
        splits: createSqliteWorkItemSplitRepository(db),
        runs: createSqliteRunRepository(db),
        inputRequests: createSqliteInputRequestRepository(db),
        git: { removeWorktree: async () => undefined },
        cleanups: { take: () => undefined, schedule: () => undefined },
        control: createRunControl(),
        dirs: { runs: "/data/runs" },
        clock: { now: () => CLOSED_AT },
      });

      await retry("item-a", "human");

      expect(items.findById("item-a")?.status).toBe("todo");
    });
  });

  describe("when the pull request is not the one the human confirmed", () => {
    test("answers pr_changed", async () => {
      const { closeAndRetry } = build();
      inReview();

      expect(
        await closeAndRetry("item-a", {
          closeReason: "approach",
          prNumber: 8,
          entry: "screen",
        }),
      ).toEqual({ ok: false, reason: "pr_changed" });
    });

    test("leaves the item in review and closes nothing", async () => {
      const { closeAndRetry, items, log } = build();
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "approach",
        prNumber: 8,
        entry: "screen",
      });

      expect([items.findById("item-a")?.status, log]).toEqual([
        "in_review",
        [],
      ]);
    });
  });

  describe("when a queued change request starts while gh reads the state", () => {
    // 並んでいた依頼が自動で始まり、タスクが進行中になる。
    function startRevision() {
      createSqliteWorkItemRepository(db).startRevision({
        requestId: "request-1",
        run: {
          extensionRepository: null,
          extensionSha: null,
          id: "run-2",
          workItemId: "item-a",
          attempt: 2,
          repository: "acme/web",
          branch: "feature/afk-1",
          startedAt: CLOSED_AT,
          originRunId: "run-1",
          continuesRunId: null,
          startSha: START,
          prNumber: 7,
          prUrl: PR_URL,
          defaultBranch: "main",
        },
        change: {
          at: CLOSED_AT,
          actor: "human",
          reason: "change_requested",
          runId: "run-2",
        },
      });
    }

    test("answers conflict", async () => {
      const { closeAndRetry } = build({ whileReadingState: startRevision });
      inReview();

      expect(
        await closeAndRetry("item-a", {
          closeReason: "approach",
          prNumber: 7,
          entry: "screen",
        }),
      ).toEqual({ ok: false, reason: "conflict" });
    });

    test("does not close the pull request under the revision", async () => {
      const { closeAndRetry, log } = build({
        whileReadingState: startRevision,
      });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "approach",
        prNumber: 7,
        entry: "screen",
      });

      expect(log).toEqual([]);
    });

    test("leaves the revision running", async () => {
      const { closeAndRetry, items } = build({
        whileReadingState: startRevision,
      });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "approach",
        prNumber: 7,
        entry: "screen",
      });

      expect(items.findById("item-a")?.status).toBe("running");
    });
  });

  describe("when a queued change request starts while gh closes the pull request", () => {
    function startRevision() {
      createSqliteWorkItemRepository(db).startRevision({
        requestId: "request-1",
        run: {
          extensionRepository: null,
          extensionSha: null,
          id: "run-2",
          workItemId: "item-a",
          attempt: 2,
          repository: "acme/web",
          branch: "feature/afk-1",
          startedAt: CLOSED_AT,
          originRunId: "run-1",
          continuesRunId: null,
          startSha: START,
          prNumber: 7,
          prUrl: PR_URL,
          defaultBranch: "main",
        },
        change: {
          at: CLOSED_AT,
          actor: "human",
          reason: "change_requested",
          runId: "run-2",
        },
      });
    }

    test("answers closed_not_finished", async () => {
      const { closeAndRetry } = build({
        whileClosing: async () => startRevision(),
      });
      inReview();

      expect(
        await closeAndRetry("item-a", {
          closeReason: "approach",
          prNumber: 7,
          entry: "screen",
        }),
      ).toEqual({ ok: false, reason: "closed_not_finished" });
    });

    test("leaves the revision running and its worktree alone", async () => {
      const { closeAndRetry, items, log } = build({
        whileClosing: async () => startRevision(),
      });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "approach",
        prNumber: 7,
        entry: "screen",
      });

      expect([items.findById("item-a")?.status, log]).toEqual([
        "running",
        ["close"],
      ]);
    });

    test("records no close reason, which the human can choose later", async () => {
      const { closeAndRetry, runs } = build({
        whileClosing: async () => startRevision(),
      });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "approach",
        prNumber: 7,
        entry: "screen",
      });

      expect(runs.findById("run-1")?.closeReason).toBeNull();
    });
  });

  describe("when the pull request sync races with it", () => {
    // 取り込みが、閉じている間に、PR が閉じたことを見つけて、タスクを終える。
    const syncFinishesFirst = (syncWith: SyncWith) => syncWith("closed")();

    test("finishes the start over when the sync finishes the item while gh closes the pull request", async () => {
      const { closeAndRetry, items } = build({
        whileClosing: syncFinishesFirst,
      });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "intent",
        prNumber: 7,
        entry: "screen",
      });

      expect(items.findById("item-a")?.status).toBe("todo");
    });

    test("succeeds when the sync finishes first", async () => {
      const { closeAndRetry } = build({ whileClosing: syncFinishesFirst });
      inReview();

      expect(
        await closeAndRetry("item-a", {
          closeReason: "intent",
          prNumber: 7,
          entry: "screen",
        }),
      ).toEqual({ ok: true });
    });

    test("removes the worktree by the sync and again by the retry, as the ordinary retry does after the sync", async () => {
      const { closeAndRetry, log } = build({ whileClosing: syncFinishesFirst });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "intent",
        prNumber: 7,
        entry: "screen",
      });

      expect(log).toEqual(["close", REMOVED, REMOVED]);
    });

    test("records the chosen close reason when the sync finishes first", async () => {
      const { closeAndRetry, runs } = build({
        whileClosing: syncFinishesFirst,
      });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "intent",
        prNumber: 7,
        entry: "screen",
      });

      expect(runs.findById("run-1")?.closeReason).toBe("intent");
    });

    test("records the end of the pull request as the factory's when the sync finishes first", async () => {
      const { closeAndRetry } = build({ whileClosing: syncFinishesFirst });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "intent",
        prNumber: 7,
        entry: "screen",
      });

      expect(historyOf("pr_closed")).toEqual([
        ["in_review", "canceled", "run-1", "factory"],
      ]);
    });

    test("records the retry after the sync's end of the pull request", async () => {
      const { closeAndRetry } = build({ whileClosing: syncFinishesFirst });
      inReview();

      await closeAndRetry("item-a", {
        closeReason: "intent",
        prNumber: 7,
        entry: "screen",
      });

      expect(historyOf("retry")).toEqual([["canceled", "todo", null, "human"]]);
    });

    test("does not touch the item again when the sync answers after the retry", async () => {
      const { closeAndRetry, syncWith, items } = build();
      inReview();
      // 取り込みが、確認待ちのタスクを読んだ後、PR の状態の答えを待つ間に、閉じてやり直すが終わる。
      const sync = syncWith("closed", async () => {
        await closeAndRetry("item-a", {
          closeReason: "approach",
          prNumber: 7,
          entry: "screen",
        });
      });

      await sync();

      expect(items.findById("item-a")?.status).toBe("todo");
    });

    test("removes the worktree only once when the sync answers after the retry", async () => {
      const { closeAndRetry, syncWith, log } = build();
      inReview();
      const sync = syncWith("closed", async () => {
        await closeAndRetry("item-a", {
          closeReason: "approach",
          prNumber: 7,
          entry: "screen",
        });
      });

      await sync();

      expect(log).toEqual(["close", REMOVED]);
    });

    test("keeps the end of the pull request as a human's when the sync answers after the retry", async () => {
      const { closeAndRetry, syncWith } = build();
      inReview();
      const sync = syncWith("closed", async () => {
        await closeAndRetry("item-a", {
          closeReason: "approach",
          prNumber: 7,
          entry: "screen",
        });
      });

      await sync();

      expect(historyOf("pr_closed")).toEqual([
        ["in_review", "canceled", "run-1", "human"],
      ]);
    });
  });
});
