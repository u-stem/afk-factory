import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import {
  type CloseAndCancelWorkItem,
  createCloseAndCancelWorkItem,
} from "@/server/application/close-and-cancel-work-item";
import type { PullRequestStatus } from "@/server/application/ports/pull-request-host";
import { createPullRequestCi } from "@/server/application/pull-request-ci";
import { createPullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { answerAllWith } from "@/server/application/pull-request-states.test-support";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createRunControl } from "@/server/application/run-control";
import { createSyncPullRequests } from "@/server/application/sync-pull-requests";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

// 保存先は本物(SQLite)、GitHub と git は偽で、PR を閉じて中止にする流れを通す。
// 同じタスクを PR の取り込みが終えたときと、同じ形で残るかを確かめる。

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

type Setup = {
  /** gh が PR を閉じる呼び出しの途中で、起きること。PR の取り込みを受ける。 */
  readonly whileClosing?: (sync: () => Promise<void>) => Promise<void>;
  /** gh が PR を閉じるのに失敗するか。 */
  readonly closeFails?: boolean;
  /** worktree を消すと投げる例外。 */
  readonly removeError?: Error;
};

// 本物の保存先と、偽の GitHub と git で、閉じて中止にすると、PR の取り込みを組み立てる。
// 偽の GitHub の呼び出しと、worktree を消した場所は、`log` に順に残る。
// 消せなかった worktree の片付けの予定は、`scheduled` に残る。
function build(setup: Setup = {}) {
  const log: string[] = [];
  const scheduled: string[] = [];
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  const git = {
    removeWorktree: async (_fullName: string, path: string, branch: string) => {
      log.push(`remove ${path} ${branch}`);
      if (setup.removeError !== undefined) throw setup.removeError;
    },
  };
  const cleanups = {
    schedule: (cleanup: { readonly runId: string }) => {
      scheduled.push(cleanup.runId);
    },
  };
  const closeAndCancel: CloseAndCancelWorkItem = createCloseAndCancelWorkItem({
    changeRequests: createSqliteChangeRequestRepository(db),
    hold: { active: () => false },
    finishReviews: () => undefined,
    workItems: items,
    runs,
    pullRequests: {
      state: async () => statusOf("open"),
      close: async () => {
        log.push("close");
        await setup.whileClosing?.(sync);
        return setup.closeFails === true
          ? {
              ok: false,
              detail: "gh pr close failed (exit 1)",
              unconfirmed: false,
            }
          : { ok: true, detail: "" };
      },
    },
    git,
    cleanups,
    dirs: { runs: "/data/runs" },
    clock: { now: () => CLOSED_AT },
    onError: () => undefined,
  });
  // 取り込みは、PR が閉じたと答える。
  const sync = createSyncPullRequests({
    recordCi: () => {},
    backoff: createQueryBackoff(),
    finishReviews: () => undefined,
    runs,
    control: createRunControl(),
    workItems: items,
    configs: { forget: () => undefined },
    blocks: { clearConfig: () => undefined },
    onMayStart: () => undefined,
    conflicts: createPullRequestConflicts(),
    ci: createPullRequestCi(() => 0),
    autoResolution: () => false,
    pullRequests: { states: answerAllWith(statusOf("closed")) },
    git: {
      pullRequestCommits: async () => ({ ok: true, commits: [] }),
      removeWorktree: git.removeWorktree,
    },
    gitTurn: (task) => task(),
    cleanups,
    clock: { now: () => CLOSED_AT },
    dirs: { runs: "/data/runs" },
    log: () => undefined,
    onError: () => undefined,
  });
  return { closeAndCancel, sync, log, scheduled, items, runs };
}

function historyOf(reason: string) {
  return db.values(
    sql`SELECT from_status, to_status, run_id, actor FROM work_item_status_changes WHERE reason = ${reason}`,
  );
}

const INPUT = {
  closeReason: "approach",
  prNumber: 7,
  entry: "screen",
} as const;
const REMOVED = "remove /data/runs/run-1/worktree feature/afk-1";

describe("closing a pull request and canceling", () => {
  test("cancels the item", async () => {
    const { closeAndCancel, items } = build();
    inReview();

    await closeAndCancel("item-a", INPUT);

    expect(items.findById("item-a")?.status).toBe("canceled");
  });

  test("records the close reason on the run that made the pull request", async () => {
    const { closeAndCancel, runs } = build();
    inReview();

    await closeAndCancel("item-a", INPUT);

    expect(runs.findById("run-1")?.closeReason).toBe("approach");
  });

  test("lets the pull request count as one closed by a human", async () => {
    const { closeAndCancel, runs } = build();
    inReview();

    await closeAndCancel("item-a", INPUT);

    expect(runs.closedPullRequestRunIds("item-a")).toEqual(new Set(["run-1"]));
  });

  test("records the end of the pull request against the run, by a human", async () => {
    const { closeAndCancel } = build();
    inReview();

    await closeAndCancel("item-a", INPUT);

    expect(historyOf("pr_closed")).toEqual([
      ["in_review", "canceled", "run-1", "human"],
    ]);
  });

  test("does not retry the item", async () => {
    const { closeAndCancel } = build();
    inReview();

    await closeAndCancel("item-a", INPUT);

    expect(historyOf("retry")).toEqual([]);
  });

  test("withdraws the queued change request", async () => {
    const { closeAndCancel } = build();
    inReview();

    await closeAndCancel("item-a", INPUT);

    expect(
      createSqliteChangeRequestRepository(db).findQueued("item-a"),
    ).toBeUndefined();
  });

  test("closes the pull request before it removes the worktree", async () => {
    const { closeAndCancel, log } = build();
    inReview();

    await closeAndCancel("item-a", INPUT);

    expect(log).toEqual(["close", REMOVED]);
  });

  test("removes the same worktree and branch as the sync does for a pull request closed on GitHub", async () => {
    const { sync, log } = build();
    inReview();

    await sync();

    expect(log).toEqual([REMOVED]);
  });

  test("leaves nothing for the sync to do afterwards", async () => {
    const { closeAndCancel, sync, log } = build();
    inReview();
    await closeAndCancel("item-a", INPUT);

    await sync();

    expect(log).toEqual(["close", REMOVED]);
  });

  test("keeps the end of the pull request as a human's after the sync", async () => {
    const { closeAndCancel, sync } = build();
    inReview();
    await closeAndCancel("item-a", INPUT);

    await sync();

    expect(historyOf("pr_closed")).toEqual([
      ["in_review", "canceled", "run-1", "human"],
    ]);
  });

  describe("when gh cannot close the pull request", () => {
    test("leaves the item in review", async () => {
      const { closeAndCancel, items } = build({ closeFails: true });
      inReview();

      await closeAndCancel("item-a", INPUT);

      expect(items.findById("item-a")?.status).toBe("in_review");
    });

    test("keeps the worktree and the queued change request", async () => {
      const { closeAndCancel, log } = build({ closeFails: true });
      inReview();

      await closeAndCancel("item-a", INPUT);

      expect([
        log.includes(REMOVED),
        createSqliteChangeRequestRepository(db).findQueued("item-a")?.id,
      ]).toEqual([false, "request-1"]);
    });
  });

  describe("when the worktree cannot be removed", () => {
    test("leaves the item canceled", async () => {
      const { closeAndCancel, items } = build({
        removeError: new Error("busy"),
      });
      inReview();

      await closeAndCancel("item-a", INPUT);

      expect(items.findById("item-a")?.status).toBe("canceled");
    });

    test("leaves the worktree to a later clean-up", async () => {
      const { closeAndCancel, scheduled } = build({
        removeError: new Error("busy"),
      });
      inReview();

      await closeAndCancel("item-a", INPUT);

      expect(scheduled).toEqual(["run-1"]);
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
      const { closeAndCancel } = build({
        whileClosing: async () => startRevision(),
      });
      inReview();

      expect(await closeAndCancel("item-a", INPUT)).toEqual({
        ok: false,
        reason: "closed_not_finished",
      });
    });

    test("leaves the revision running and its worktree alone", async () => {
      const { closeAndCancel, items, log } = build({
        whileClosing: async () => startRevision(),
      });
      inReview();

      await closeAndCancel("item-a", INPUT);

      expect([items.findById("item-a")?.status, log]).toEqual([
        "running",
        ["close"],
      ]);
    });
  });

  describe("when the pull request sync finishes the item while gh closes the pull request", () => {
    test("succeeds", async () => {
      const { closeAndCancel } = build({ whileClosing: (sync) => sync() });
      inReview();

      expect(await closeAndCancel("item-a", INPUT)).toEqual({ ok: true });
    });

    test("records the chosen close reason", async () => {
      const { closeAndCancel, runs } = build({
        whileClosing: (sync) => sync(),
      });
      inReview();

      await closeAndCancel("item-a", INPUT);

      expect(runs.findById("run-1")?.closeReason).toBe("approach");
    });

    test("removes the worktree only once, by the sync", async () => {
      const { closeAndCancel, log } = build({ whileClosing: (sync) => sync() });
      inReview();

      await closeAndCancel("item-a", INPUT);

      expect(log).toEqual(["close", REMOVED]);
    });
  });
});
