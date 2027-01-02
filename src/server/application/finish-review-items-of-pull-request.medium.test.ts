import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createCloseAndCancelWorkItem } from "@/server/application/close-and-cancel-work-item";
import { createCloseAndRetryWorkItem } from "@/server/application/close-and-retry-work-item";
import { createFinishClosedPullRequestItems } from "@/server/application/finish-closed-pull-request-items";
import {
  createFinishReviewItemsOfPullRequest,
  type FinishReviewItemsOfPullRequest,
} from "@/server/application/finish-review-items-of-pull-request";
import type { PullRequestStatus } from "@/server/application/ports/pull-request-host";
import type { PullRequestLocation } from "@/server/application/ports/pull-request-intake-store";
import { createPullRequestCi } from "@/server/application/pull-request-ci";
import { createPullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { answerAllWith } from "@/server/application/pull-request-states.test-support";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createResolveReviewOrigin } from "@/server/application/resolve-review-origin";
import { createRetryWorkItem } from "@/server/application/retry-work-item";
import { createRunControl } from "@/server/application/run-control";
import { createSyncPullRequests } from "@/server/application/sync-pull-requests";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteInputRequestRepository } from "@/server/infrastructure/db/sqlite-input-request-repository";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { createSqliteWorkItemSplitRepository } from "@/server/infrastructure/db/sqlite-work-item-split-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

// 保存先は本物(SQLite)、GitHub と git は偽で、元のタスクが PR の終わりを取り込んだとき、
// その PR のレビューのタスクが、5分ごとの見張りの回と同じ形で終わるかを確かめる。

const AT = new Date("2026-12-09T09:00:00.000Z");
const ROUND_AT = new Date("2026-12-09T09:05:00.000Z");
const HEAD = "a".repeat(40);

const REPORT: ReviewReport = {
  outcome: "reviewed",
  stopReason: null,
  summary: "Done.",
  findings: [],
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: HEAD,
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

let db: AppDatabase;
let errors: unknown[];
let logs: string[];

beforeEach(() => {
  db = openTestDatabase();
  errors = [];
  logs = [];
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({ id: "p1", name: "Blog", createdAt: AT, updatedAt: AT });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/blog",
    githubId: "R_1",
    createdAt: AT,
  });
});

afterEach(() => {
  db.$client.close();
});

function workItem(
  id: string,
  overrides: Partial<NewWorkItem> = {},
): NewWorkItem {
  return {
    id,
    title: `Title of ${id}`,
    kind: "feature",
    description: "",
    productId: "p1",
    repository: null,
    source: "ui",
    status: "in_review",
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
  };
}

// ファクトリーが PR を作った、確認待ちのタスク origin。PR を作った実行は run-origin。
function addOrigin(
  options: {
    prNumber?: number;
    repositoryId?: string | null;
    status?: NewWorkItem["status"];
    productId?: string | null;
  } = {},
) {
  createSqliteWorkItemRepository(db).add(
    workItem("origin", {
      status: options.status ?? "in_review",
      ...(options.productId === undefined
        ? {}
        : { productId: options.productId }),
    }),
  );
  const runs = createSqliteRunRepository(db);
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-origin",
    workItemId: "origin",
    attempt: 1,
    repository: "acme/blog",
    branch: "feature/origin",
    startedAt: AT,
    ...(options.repositoryId === undefined
      ? { repositoryId: "R_1" }
      : { repositoryId: options.repositoryId }),
  });
  runs.update("run-origin", {
    result: "succeeded",
    startSha: HEAD,
    prNumber: options.prNumber ?? 7,
    prUrl: `https://github.com/acme/blog/pull/${options.prNumber ?? 7}`,
  });
}

function pullRequest(
  overrides: Partial<PullRequestLocation> = {},
): PullRequestLocation {
  return {
    id: "PR_1",
    repository: "acme/blog",
    repositoryId: "R_1",
    number: 7,
    url: "https://github.com/acme/blog/pull/7",
    ...overrides,
  };
}

// ラベルを付けた PR を、レビューのタスクにする。`status` が確認待ちか、着手待ちで結果が出ているなら、報告のある実行を足す。
function addReview(
  id: string,
  options: {
    pullRequest?: PullRequestLocation;
    status?: string;
    withReport?: boolean;
    withRun?: boolean;
  } = {},
) {
  const status = options.status ?? "reported";
  createSqlitePullRequestIntakeStore(db).addItem({
    item: workItem(id, {
      kind: "review",
      source: "github_pull_request",
      status: "todo",
    }),
    pullRequest: options.pullRequest ?? pullRequest(),
    triggeredAt: AT,
    headSha: HEAD,
    at: AT,
  });
  db.run(sql`UPDATE work_items SET status = ${status} WHERE id = ${id}`);
  const withReport = options.withReport ?? status === "reported";
  if (!withReport && options.withRun !== true) return;
  const runs = createSqliteRunRepository(db);
  const runId = `run-${id}`;
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: runId,
    workItemId: id,
    attempt: 1,
    repository: "acme/blog",
    branch: `review/${id}`,
    startedAt: AT,
  });
  runs.update(runId, {
    result: "succeeded",
    ...(withReport ? { reviewReport: REPORT } : {}),
  });
}

function build(
  overrides: {
    /** 真を返したタスクを終わらせるとき、保存先が投げる。 */
    readonly failFinish?: (id: string) => boolean;
    readonly resolveFails?: boolean;
  } = {},
) {
  const items = createSqliteWorkItemRepository(db);
  const store = createSqlitePullRequestIntakeStore(db);
  const resolver = createResolveReviewOrigin({
    repository: items,
    runs: createSqliteRunRepository(db),
    pullRequests: store,
    issues: createSqliteIssueIntakeStore(db, () => {}),
    products: createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }),
  });
  const finishReviews: FinishReviewItemsOfPullRequest =
    createFinishReviewItemsOfPullRequest({
      workItems: {
        findById: (id) => items.findById(id),
        finish: (id, from, to, change) => {
          if (overrides.failFinish?.(id) === true) {
            throw new Error(`finish of ${id} failed`);
          }
          return items.finish(id, from, to, change);
        },
      },
      pullRequests: store,
      reviews: overrides.resolveFails
        ? {
            reviewItemsOf: () => {
              throw new Error("the records cannot be read");
            },
          }
        : resolver,
      clock: { now: () => ROUND_AT },
      log: (message) => {
        logs.push(message);
      },
      onError: (error) => {
        errors.push(error);
      },
    });
  return { finishReviews, items, store };
}

function originRun() {
  const run = createSqliteRunRepository(db).findById("run-origin");
  if (run === undefined) throw new Error("No run");
  return run;
}

// 削除の印のあるタスクも読むので、保存先を直に引く。
function statusOf(id: string) {
  return db.values(sql`SELECT status FROM work_items WHERE id = ${id}`)[0]?.[0];
}

function historyOf(id: string) {
  return db.values(
    sql`SELECT from_status, to_status, reason, actor, run_id FROM work_item_status_changes WHERE work_item_id = ${id} AND reason LIKE 'pr_%'`,
  );
}

describe("the review items of a pull request that ended", () => {
  test("finishes the review item in confirmation as done for a closed pull request", () => {
    addOrigin();
    addReview("review");
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(statusOf("review")).toBe("done");
  });

  test("records the closed pull request the way the round does", () => {
    addOrigin();
    addReview("review");
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(historyOf("review")).toEqual([
      ["reported", "done", "pr_closed", "factory", null],
    ]);
  });

  test("records a merged pull request with its own reason", () => {
    addOrigin();
    addReview("review");
    const { finishReviews } = build();

    finishReviews(originRun(), "merged");

    expect(historyOf("review")).toEqual([
      ["reported", "done", "pr_merged", "factory", null],
    ]);
  });

  test("finishes a review item that waits for a re-review as done", () => {
    addOrigin();
    addReview("review", { status: "todo", withReport: true });
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(historyOf("review")).toEqual([
      ["todo", "done", "pr_closed", "factory", null],
    ]);
  });

  test("finishes a held review item that has a result as done", () => {
    addOrigin();
    addReview("review", { status: "on_hold", withReport: true });
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(statusOf("review")).toBe("done");
  });

  test("cancels a review item that has not started, with the reason of the round", () => {
    addOrigin();
    addReview("review", { status: "todo" });
    const { finishReviews } = build();

    finishReviews(originRun(), "merged");

    expect(historyOf("review")).toEqual([
      ["todo", "canceled", "pr_closed", "factory", null],
    ]);
  });

  test("logs what it finished, as the round does", () => {
    addOrigin();
    addReview("review");
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(logs).toEqual([
      "Finished the review item of the pull request acme/blog#7: the pull request is closed",
    ]);
  });

  test("leaves a review item that is running", () => {
    addOrigin();
    addReview("review", { status: "running", withRun: true });
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(statusOf("review")).toBe("running");
  });

  test("leaves a review item that is paused", () => {
    addOrigin();
    addReview("review", { status: "paused", withRun: true });
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(statusOf("review")).toBe("paused");
  });

  test("leaves a review item that failed", () => {
    addOrigin();
    addReview("review", { status: "failed", withRun: true });
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(statusOf("review")).toBe("failed");
  });

  test("leaves a review item that has a deletion mark", () => {
    addOrigin();
    addReview("review");
    createSqliteWorkItemRepository(db).markDeleted("review", AT);
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(statusOf("review")).toBe("reported");
  });

  test("leaves the review item of another pull request", () => {
    addOrigin();
    addReview("review-of-this");
    addReview("review", {
      pullRequest: pullRequest({
        id: "PR_2",
        number: 8,
        url: "https://github.com/acme/blog/pull/8",
      }),
    });
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(statusOf("review")).toBe("reported");
  });

  test("leaves a review item of another pull request that has not started", () => {
    addOrigin();
    addReview("review", { status: "todo" });
    addReview("other", {
      status: "todo",
      pullRequest: pullRequest({
        id: "PR_2",
        number: 8,
        url: "https://github.com/acme/blog/pull/8",
      }),
    });
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(statusOf("other")).toBe("todo");
  });

  test("leaves the review item of a pull request with the same number in another repository", () => {
    addOrigin();
    addReview("review", {
      pullRequest: pullRequest({ repositoryId: "R_OTHER" }),
    });
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(statusOf("review")).toBe("reported");
  });

  test("matches a run that has no repository ID through the registered repository", () => {
    addOrigin({ repositoryId: null });
    addReview("review");
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(statusOf("review")).toBe("done");
  });

  test("leaves a review item that no repository ID can verify", () => {
    // 実行も、Issue の記録も、プロダクトの登録も、リポジトリの ID を持たない。表記と番号だけでは、作り直したリポジトリのタスクと区別できない。
    addOrigin({ repositoryId: null, productId: null });
    // 作り直したリポジトリは、別のプロダクトに、同じ表記で登録されている。
    const products = createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    });
    products.add({ id: "p2", name: "Blog 2", createdAt: AT, updatedAt: AT });
    products.addRepository({
      id: "r2",
      productId: "p2",
      fullName: "acme/blog",
      githubId: "R_RECREATED",
      createdAt: AT,
    });
    addReview("review", {
      pullRequest: pullRequest({ repositoryId: "R_RECREATED" }),
    });
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(statusOf("review")).toBe("reported");
  });

  test("finishes a review item that the repository ID of the run verifies", () => {
    addOrigin({ productId: null });
    addReview("review");
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(statusOf("review")).toBe("done");
  });

  test("does nothing when the pull request has no review item", () => {
    addOrigin();
    const { finishReviews } = build();

    finishReviews(originRun(), "closed");

    expect(logs).toEqual([]);
  });

  test("does nothing for a run that made no pull request", () => {
    addOrigin();
    addReview("review");
    const { finishReviews } = build();

    finishReviews({ ...originRun(), prNumber: null }, "closed");

    expect(statusOf("review")).toBe("reported");
  });

  test("does nothing when the origin item is gone", () => {
    addOrigin();
    addReview("review");
    const { finishReviews } = build();

    finishReviews({ ...originRun(), workItemId: "missing" }, "closed");

    expect(statusOf("review")).toBe("reported");
  });

  describe("when finishing a review item fails", () => {
    test("reports the failure through the error callback", () => {
      addOrigin();
      addReview("review");
      const { finishReviews } = build({ failFinish: () => true });

      finishReviews(originRun(), "closed");

      expect(errors).toEqual([new Error("finish of review failed")]);
    });

    test("reports the failure of an item that has not started", () => {
      addOrigin();
      addReview("review", { status: "todo" });
      const { finishReviews } = build({ failFinish: () => true });

      finishReviews(originRun(), "closed");

      expect(errors).toHaveLength(1);
    });

    test("goes on to the next review item", () => {
      addOrigin();
      addReview("review-a");
      addReview("review-b", {
        pullRequest: pullRequest({ id: "PR_1b" }),
      });
      const { finishReviews } = build({
        failFinish: (id) => id === "review-a",
      });

      finishReviews(originRun(), "closed");

      expect(statusOf("review-b")).toBe("done");
    });

    test("does not throw when the records cannot be read", () => {
      addOrigin();
      addReview("review");
      const { finishReviews } = build({ resolveFails: true });

      finishReviews(originRun(), "closed");

      expect(errors).toEqual([new Error("the records cannot be read")]);
    });
  });
});

describe("the round that comes after", () => {
  // 5分ごとの回。GitHub は、PR が閉じていると答える。
  function round(state: "closed" | "merged") {
    const store = createSqlitePullRequestIntakeStore(db);
    const roundErrors: unknown[] = [];
    const roundLogs: string[] = [];
    const finishRound = createFinishClosedPullRequestItems({
      settings: {
        get: () => ({ ...DEFAULT_FACTORY_SETTINGS, pullRequestReview: true }),
      },
      store,
      github: {
        readPullRequestStates: async (ids) => ({
          ok: true,
          value: new Map(ids.map((id) => [id, state])),
        }),
      },
      workItems: createSqliteWorkItemRepository(db),
      clock: { now: () => new Date("2026-12-09T09:10:00.000Z") },
      log: (message) => {
        roundLogs.push(message);
      },
      onError: (error) => {
        roundErrors.push(error);
      },
    });
    return { finishRound, roundErrors, roundLogs };
  }

  test("finds nothing to finish again", async () => {
    addOrigin();
    addReview("review");
    build().finishReviews(originRun(), "closed");
    const { finishRound, roundLogs } = round("closed");

    await finishRound();

    expect(roundLogs).toEqual([]);
  });

  test("leaves the history as it was", async () => {
    addOrigin();
    addReview("review");
    build().finishReviews(originRun(), "closed");
    const { finishRound } = round("closed");

    await finishRound();

    expect(historyOf("review")).toEqual([
      ["reported", "done", "pr_closed", "factory", null],
    ]);
  });

  test("does not report an error", async () => {
    addOrigin();
    addReview("review");
    build().finishReviews(originRun(), "closed");
    const { finishRound, roundErrors } = round("closed");

    await finishRound();

    expect(roundErrors).toEqual([]);
  });

  test("leaves the finished time as it was", async () => {
    addOrigin();
    addReview("review");
    build().finishReviews(originRun(), "closed");
    const { finishRound } = round("closed");

    await finishRound();

    expect(
      db.values(sql`SELECT finished_at FROM work_items WHERE id = 'review'`),
    ).toEqual([[ROUND_AT.getTime()]]);
  });

  test("is not undone by the use case when the round came first", async () => {
    addOrigin();
    addReview("review");
    const { finishRound } = round("closed");
    await finishRound();
    const before = historyOf("review");

    build().finishReviews(originRun(), "closed");

    expect(historyOf("review")).toEqual(before);
  });

  test("finishes it again with this use case without a second history row", () => {
    addOrigin();
    addReview("review");
    const { finishReviews } = build();
    finishReviews(originRun(), "closed");

    finishReviews(originRun(), "closed");

    expect(historyOf("review")).toHaveLength(1);
  });
});

// 元のタスクが PR の終わりを取り込む、3つの道。どれも、同じタスクを、レビューのタスクと一緒に終える。
describe("the paths that learn the end of the pull request", () => {
  const START_AT = new Date("2026-12-09T09:00:00.000Z");

  function statusFor(state: PullRequestStatus["state"]): PullRequestStatus {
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

  function sync(state: "closed" | "merged") {
    const { finishReviews } = build();
    return createSyncPullRequests({
      recordCi: () => {},
      backoff: createQueryBackoff(),
      runs: createSqliteRunRepository(db),
      control: createRunControl(),
      workItems: createSqliteWorkItemRepository(db),
      finishReviews,
      configs: { forget: () => undefined },
      blocks: { clearConfig: () => undefined },
      onMayStart: () => undefined,
      conflicts: createPullRequestConflicts(),
      ci: createPullRequestCi(() => 0),
      autoResolution: () => false,
      pullRequests: { states: answerAllWith(statusFor(state)) },
      git: {
        pullRequestCommits: async () => ({ ok: true, commits: [] }),
        removeWorktree: async () => undefined,
      },
      gitTurn: (task) => task(),
      cleanups: { schedule: () => undefined },
      clock: { now: () => START_AT },
      dirs: { runs: "/data/runs" },
      log: () => undefined,
      onError: () => undefined,
    });
  }

  const git = { removeWorktree: async () => undefined };

  function pullRequests() {
    return {
      state: async () => statusFor("open"),
      close: async () => ({ ok: true, detail: "" }) as const,
    };
  }

  function closeAndCancel() {
    const { finishReviews } = build();
    return createCloseAndCancelWorkItem({
      changeRequests: createSqliteChangeRequestRepository(db),
      hold: { active: () => false },
      workItems: createSqliteWorkItemRepository(db),
      runs: createSqliteRunRepository(db),
      pullRequests: pullRequests(),
      finishReviews,
      git,
      cleanups: { schedule: () => undefined },
      dirs: { runs: "/data/runs" },
      clock: { now: () => START_AT },
      onError: () => undefined,
    });
  }

  function closeAndRetry() {
    const { finishReviews } = build();
    const items = createSqliteWorkItemRepository(db);
    const runs = createSqliteRunRepository(db);
    return createCloseAndRetryWorkItem({
      changeRequests: createSqliteChangeRequestRepository(db),
      hold: { active: () => false },
      workItems: items,
      runs,
      pullRequests: pullRequests(),
      finishReviews,
      retry: createRetryWorkItem({
        documentApprovalDelegated: () => false,
        resultAnswersDelegated: () => false,
        workItems: items,
        splits: createSqliteWorkItemSplitRepository(db),
        runs,
        inputRequests: createSqliteInputRequestRepository(db),
        git,
        cleanups: { take: () => undefined, schedule: () => undefined },
        control: createRunControl(),
        dirs: { runs: "/data/runs" },
        clock: { now: () => START_AT },
      }),
      clock: { now: () => START_AT },
      onError: () => undefined,
    });
  }

  const INPUT = {
    closeReason: "approach",
    prNumber: 7,
    entry: "screen",
  } as const;

  test("the sync finishes the review item when the pull request is closed on GitHub", async () => {
    addOrigin();
    addReview("review");

    await sync("closed")();

    expect(historyOf("review")).toEqual([
      ["reported", "done", "pr_closed", "factory", null],
    ]);
  });

  test("the sync finishes the review item when the pull request is merged", async () => {
    addOrigin();
    addReview("review");

    await sync("merged")();

    expect(historyOf("review")).toEqual([
      ["reported", "done", "pr_merged", "factory", null],
    ]);
  });

  test("the sync finishes the review item of an origin item that is canceled with it", async () => {
    addOrigin();
    addReview("review");

    await sync("closed")();

    expect(statusOf("origin")).toBe("canceled");
  });

  test("close and cancel finishes the review item", async () => {
    addOrigin();
    addReview("review");

    await closeAndCancel()("origin", INPUT);

    expect(historyOf("review")).toEqual([
      ["reported", "done", "pr_closed", "factory", null],
    ]);
  });

  test("close and retry finishes the review item of the old pull request", async () => {
    addOrigin();
    addReview("review");

    await closeAndRetry()("origin", INPUT);

    expect(historyOf("review")).toEqual([
      ["reported", "done", "pr_closed", "factory", null],
    ]);
  });

  test("close and retry puts the origin item back to todo", async () => {
    addOrigin();
    addReview("review");

    await closeAndRetry()("origin", INPUT);

    expect(statusOf("origin")).toBe("todo");
  });

  test("close and cancel finishes the review item once when the sync reads the closed pull request later", async () => {
    addOrigin();
    addReview("review");
    await closeAndCancel()("origin", INPUT);

    await sync("closed")();

    expect(historyOf("review")).toHaveLength(1);
  });

  test("close and cancel leaves the review item when gh cannot close the pull request", async () => {
    addOrigin();
    addReview("review");
    const { finishReviews } = build();
    const failing = createCloseAndCancelWorkItem({
      changeRequests: createSqliteChangeRequestRepository(db),
      hold: { active: () => false },
      workItems: createSqliteWorkItemRepository(db),
      runs: createSqliteRunRepository(db),
      pullRequests: {
        state: async () => statusFor("open"),
        close: async () => ({
          ok: false,
          detail: "exit 1",
          unconfirmed: false,
        }),
      },
      finishReviews,
      git,
      cleanups: { schedule: () => undefined },
      dirs: { runs: "/data/runs" },
      clock: { now: () => START_AT },
      onError: () => undefined,
    });

    await failing("origin", INPUT);

    expect(statusOf("review")).toBe("reported");
  });

  test("the origin item is still canceled when the review item cannot be finished", async () => {
    addOrigin();
    addReview("review");
    const items = createSqliteWorkItemRepository(db);
    const { finishReviews } = build({ failFinish: () => true });
    const failing = createSyncPullRequests({
      recordCi: () => {},
      backoff: createQueryBackoff(),
      runs: createSqliteRunRepository(db),
      control: createRunControl(),
      workItems: items,
      finishReviews,
      configs: { forget: () => undefined },
      blocks: { clearConfig: () => undefined },
      onMayStart: () => undefined,
      conflicts: createPullRequestConflicts(),
      ci: createPullRequestCi(() => 0),
      autoResolution: () => false,
      pullRequests: { states: answerAllWith(statusFor("closed")) },
      git: {
        pullRequestCommits: async () => ({ ok: true, commits: [] }),
        removeWorktree: async () => undefined,
      },
      gitTurn: (task) => task(),
      cleanups: { schedule: () => undefined },
      clock: { now: () => START_AT },
      dirs: { runs: "/data/runs" },
      log: () => undefined,
      onError: () => undefined,
    });

    await failing();

    expect(items.findById("origin")?.status).toBe("canceled");
  });
});
