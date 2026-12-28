import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { PullRequestStatus } from "@/server/application/ports/pull-request-host";
import { createPullRequestCi } from "@/server/application/pull-request-ci";
import { createPullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { answerAllWith } from "@/server/application/pull-request-states.test-support";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createQueueAutoConflictResolution } from "@/server/application/queue-auto-conflict-resolution";
import { createRunControl } from "@/server/application/run-control";
import { createSyncPullRequests } from "@/server/application/sync-pull-requests";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

// 保存先は本物(SQLite)、GitHub と git は偽で、PR の結果の取り込みを通す。
// 状態と実行の書き込みが、1つのトランザクションで、期待どおりに残るかを確かめる。

const AT = new Date("2026-12-04T09:00:00.000Z");
const SYNCED_AT = new Date("2026-12-05T09:00:00.000Z");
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
function inReviewWithRequest() {
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  const requests = createSqliteChangeRequestRepository(db);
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
  requests.add({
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
  return { items, runs, requests };
}

// 並んでいる依頼で、修正の実行 run-2 を始める。`paused` なら、利用者が一時停止する。
function startRevision(
  items: ReturnType<typeof createSqliteWorkItemRepository>,
  revision: "running" | "paused",
) {
  items.startRevision({
    requestId: "request-1",
    run: {
      extensionRepository: null,
      extensionSha: null,
      id: "run-2",
      workItemId: "item-a",
      attempt: 2,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: AT,
      originRunId: "run-1",
      continuesRunId: null,
      startSha: START,
      prNumber: 7,
      prUrl: PR_URL,
      defaultBranch: "main",
    },
    change: {
      at: AT,
      actor: "human",
      reason: "change_requested",
      runId: "run-2",
    },
  });
  if (revision === "paused") {
    items.setStatus("item-a", "running", "paused", {
      at: AT,
      actor: "human",
      reason: "pause",
      runId: "run-2",
      run: { result: "paused", pauseReason: "user", pausedAt: AT },
    });
  }
}

// 本物の保存先と、偽の GitHub と git で、PR の取り込みを組み立てる。
function buildSync(
  state: PullRequestStatus["state"],
  control = createRunControl(),
) {
  const removed: string[] = [];
  const sync = createSyncPullRequests({
    recordCi: () => {},
    backoff: createQueryBackoff(),
    finishReviews: () => undefined,
    runs: createSqliteRunRepository(db),
    control,
    workItems: createSqliteWorkItemRepository(db),
    configs: { forget: () => undefined },
    blocks: { clearConfig: () => undefined },
    onMayStart: () => undefined,
    conflicts: createPullRequestConflicts(),
    ci: createPullRequestCi(() => 0),
    autoResolution: () => false,
    pullRequests: {
      states: answerAllWith(
        state === "open"
          ? {
              state,
              mergeable: "mergeable",
              baseRefName: "main",
              headSha: null,
              approved: false,
              autoMerge: false,
            }
          : { state },
      ),
    },
    git: {
      pullRequestCommits: async () => ({ ok: true, commits: [] }),
      removeWorktree: async (_fullName, path, branch) => {
        removed.push(`${path} ${branch}`);
      },
    },
    gitTurn: (task) => task(),
    cleanups: { schedule: () => undefined },
    clock: { now: () => SYNCED_AT },
    dirs: { runs: "/data/runs" },
    log: () => undefined,
    onError: () => undefined,
  });
  return { sync, removed };
}

function historyOf(reason: string) {
  return db.values(
    sql`SELECT from_status, to_status, run_id, actor FROM work_item_status_changes WHERE reason = ${reason}`,
  );
}

describe("syncing a pull request while a revision run is going", () => {
  test.each(["running", "paused"] as const)(
    "finishes an item with a %s revision run when the pull request is merged",
    async (revision) => {
      const { items, runs } = inReviewWithRequest();
      startRevision(items, revision);

      await buildSync("merged").sync();

      expect([
        items.findById("item-a")?.status,
        runs.findById("run-2")?.result,
        runs.findById("run-1")?.humanCommitCount,
      ]).toEqual(["done", "canceled", 0]);
    },
  );

  test("cancels an item with a revision run when the pull request is closed", async () => {
    const { items, runs } = inReviewWithRequest();
    startRevision(items, "running");

    await buildSync("closed").sync();

    expect([
      items.findById("item-a")?.status,
      runs.findById("run-2")?.result,
    ]).toEqual(["canceled", "canceled"]);
  });

  test("records the end of the pull request against the run that made it", async () => {
    const { items } = inReviewWithRequest();
    startRevision(items, "paused");

    await buildSync("merged").sync();

    expect(historyOf("pr_merged")).toEqual([
      ["paused", "done", "run-1", "factory"],
    ]);
  });

  test("removes the worktree of the run that made the pull request", async () => {
    const { items } = inReviewWithRequest();
    startRevision(items, "running");
    const { sync, removed } = buildSync("closed");

    await sync();

    expect(removed).toEqual(["/data/runs/run-1/worktree feature/afk-1"]);
  });

  test("leaves everything while the pull request is open", async () => {
    const { items, runs } = inReviewWithRequest();
    startRevision(items, "running");

    await buildSync("open").sync();

    expect([
      items.findById("item-a")?.status,
      runs.findById("run-2")?.result,
    ]).toEqual(["running", "running"]);
  });

  test("leaves a revision run in the critical section for the next round", async () => {
    const { items } = inReviewWithRequest();
    startRevision(items, "running");
    const control = createRunControl();
    control.begin("run-2").enterCritical();

    await buildSync("merged", control).sync();

    expect(items.findById("item-a")?.status).toBe("running");
  });

  test("stops the flow of the revision run", async () => {
    const { items } = inReviewWithRequest();
    startRevision(items, "running");
    const control = createRunControl();
    const flow = control.begin("run-2");

    await buildSync("closed", control).sync();

    expect(flow.signal.aborted).toBe(true);
  });

  test("leaves the worktree to the cleanup while the flow is still running", async () => {
    const { items } = inReviewWithRequest();
    startRevision(items, "running");
    const control = createRunControl();
    control.begin("run-2");
    const { sync, removed } = buildSync("closed", control);

    await sync();

    expect(removed).toEqual([]);
  });
});

describe("a queued change request when the pull request ends", () => {
  test.each(["merged", "closed"] as const)(
    "is withdrawn together with the finish of the item (%s)",
    async (state) => {
      const { requests } = inReviewWithRequest();

      await buildSync(state).sync();

      expect(requests.findQueued("item-a")).toBeUndefined();
    },
  );

  test("stays as a row with the time of the sync", async () => {
    inReviewWithRequest();

    await buildSync("closed").sync();

    expect(db.values(sql`SELECT withdrawn_at FROM change_requests`)).toEqual([
      [SYNCED_AT.getTime()],
    ]);
  });

  test("stays queued while the pull request is open", async () => {
    const { requests } = inReviewWithRequest();

    await buildSync("open").sync();

    expect(requests.findQueued("item-a")?.id).toBe("request-1");
  });
});

describe("the automatic resolution in one round of the sync", () => {
  const PUSHED = "b".repeat(40);

  // 本物の保存先、衝突の印、並べるユースケースで、取り込み1回を組み立てる。GitHub は、衝突している開いた PR を答える。
  function buildAutoSync(head: string | null) {
    const conflicts = createPullRequestConflicts();
    const sync = createSyncPullRequests({
      recordCi: () => {},
      backoff: createQueryBackoff(),
      finishReviews: () => undefined,
      runs: createSqliteRunRepository(db),
      control: createRunControl(),
      workItems: createSqliteWorkItemRepository(db),
      configs: { forget: () => undefined },
      blocks: { clearConfig: () => undefined },
      onMayStart: () => undefined,
      conflicts,
      ci: createPullRequestCi(() => 0),
      autoResolution: createQueueAutoConflictResolution({
        workItems: createSqliteWorkItemRepository(db),
        runs: createSqliteRunRepository(db),
        changeRequests: createSqliteChangeRequestRepository(db),
        settings: {
          get: () => ({ ...DEFAULT_FACTORY_SETTINGS, autoRun: true }),
        },
        conflicts,
        reviewHold: () => false,
        clock: { now: () => SYNCED_AT },
        idGenerator: { generate: () => crypto.randomUUID() },
        onMayStart: () => undefined,
      }),
      pullRequests: {
        states: answerAllWith({
          state: "open",
          mergeable: "conflicting",
          baseRefName: "main",
          headSha: head,
          approved: false,
          autoMerge: false,
        }),
      },
      git: {
        pullRequestCommits: async () => ({ ok: true, commits: [] }),
        removeWorktree: async () => undefined,
      },
      gitTurn: (task) => task(),
      cleanups: { schedule: () => undefined },
      clock: { now: () => SYNCED_AT },
      dirs: { runs: "/data/runs" },
      log: () => undefined,
      onError: () => undefined,
    });
    return { sync, conflicts };
  }

  // PR を作った実行が push したコミットと、既定のブランチを持つ、確認待ちのタスク。並んでいる依頼はない。
  function inReviewWithoutRequest() {
    const { requests, runs } = inReviewWithRequest();
    requests.withdrawQueued("item-a", AT);
    runs.update("run-1", { pushedSha: PUSHED, defaultBranch: "main" });
    return { requests };
  }

  test("marks the pull request and queues the request in the same round", async () => {
    const { requests } = inReviewWithoutRequest();
    const { sync, conflicts } = buildAutoSync(PUSHED);

    await sync();

    expect([
      conflicts.has("run-1"),
      requests.findQueued("item-a")?.entries.map((entry) => entry.kind),
    ]).toEqual([true, ["auto_conflict"]]);
  });

  test("queues once in two rounds of the same state", async () => {
    const { requests } = inReviewWithoutRequest();
    const { sync } = buildAutoSync(PUSHED);

    await sync();
    await sync();

    expect(requests.listQueued()).toHaveLength(1);
  });

  test("marks the pull request and queues nothing when someone else pushed the head", async () => {
    const { requests } = inReviewWithoutRequest();
    const { sync, conflicts } = buildAutoSync("c".repeat(40));

    await sync();

    expect([conflicts.has("run-1"), requests.listQueued()]).toEqual([true, []]);
  });
});
