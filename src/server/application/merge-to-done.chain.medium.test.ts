import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { createGetMetrics } from "@/server/application/get-metrics";
import type { GithubMergeChecks } from "@/server/application/ports/github-merge-checks";
import { createPullRequestCi } from "@/server/application/pull-request-ci";
import { createPullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { answerAllWith } from "@/server/application/pull-request-states.test-support";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createRunControl } from "@/server/application/run-control";
import { createSyncPullRequests } from "@/server/application/sync-pull-requests";
import { createWatchMergedPullRequests } from "@/server/application/watch-merged-pull-requests";
import type {
  DefaultBranchHead,
  MergeCheckState,
} from "@/server/domain/post-merge";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteMetricsSource } from "@/server/infrastructure/db/sqlite-metrics-source";
import { createSqlitePostMergeWatchStore } from "@/server/infrastructure/db/sqlite-post-merge-watch-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

// 連鎖: PR の取り込みがマージのコミットを書く -> マージ後の見張りがそれを読む -> タスクが完了になる。
// 1つの SQLite を、前の段が書いた値のまま次の段に渡す。段の間に、DB への書き込みを挟まない。
//
// ここで確かめるのは、次のとおりである。
// - マージ後の CI で、完了になるタスクと、待ち続けるタスクと、失敗が指標に数えられること
// - 失敗の後に CI が通ると、タスクが完了になり、指標では成功に数えられること
// 別のテストが持つもの:
// - 複数の PR の失敗の割合は、domain/metrics.small.test.ts の "rates the merges whose CI failed among the merges whose CI passed or failed" が持つ
// 各段の単独の振る舞いは、sync-pull-requests と watch-merged-pull-requests の small / medium が持つ。
// ここで確かめるのは、段をまたぐ値(マージのコミットの SHA)が、実際に通じることだけである。

const AT = new Date("2026-12-04T09:00:00.000Z");
const MERGED_AT = new Date("2026-12-05T09:00:00.000Z");
const WATCHED_AT = new Date("2026-12-05T09:05:00.000Z");
const START = "a".repeat(40);
const MERGE_COMMIT = "9".repeat(40);
const PR_URL = "https://github.com/acme/web/pull/7";

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

// 登録したリポジトリ acme/web を持つプロダクトと、PR を作った実行 run-1 を持つ確認待ちのタスク item-a。
function inReview() {
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({ id: "p1", name: "Web", createdAt: AT, updatedAt: AT });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/web",
    githubId: "R_1",
    createdAt: AT,
  });
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  items.add({
    id: "item-a",
    source: "ui",
    title: "Title",
    kind: "feature",
    description: "",
    productId: "p1",
    repository: "acme/web",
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
  return { items, runs, products };
}

// マージされた PR を、マージのコミットの SHA 付きで答える GitHub で、PR の取り込みを組み立てる。
function buildSync(world: ReturnType<typeof inReview>) {
  return createSyncPullRequests({
    recordCi: () => {},
    backoff: createQueryBackoff(),
    finishReviews: () => undefined,
    runs: world.runs,
    control: createRunControl(),
    workItems: world.items,
    configs: { forget: () => undefined },
    blocks: { clearConfig: () => undefined },
    onMayStart: () => undefined,
    conflicts: createPullRequestConflicts(),
    ci: createPullRequestCi(() => 0),
    autoResolution: () => false,
    pullRequests: {
      states: answerAllWith({
        state: "merged",
        mergeCommitSha: MERGE_COMMIT,
      }),
    },
    git: {
      pullRequestCommits: async () => ({ ok: true, commits: [] }),
      removeWorktree: async () => undefined,
    },
    gitTurn: (task) => task(),
    cleanups: { schedule: () => undefined },
    clock: { now: () => MERGED_AT },
    dirs: { runs: "/data/runs" },
    log: () => undefined,
    onError: (error) => {
      throw error;
    },
  });
}

// 問い合わせた SHA を控え、決めた SHA だけに状態を答える GitHub で、マージ後の見張りを組み立てる。
function buildWatch(
  world: ReturnType<typeof inReview>,
  checks: { state: MergeCheckState; head?: DefaultBranchHead },
) {
  const asked: string[] = [];
  const github: Pick<
    GithubMergeChecks,
    "readMergeCheckStates" | "readDefaultBranchHead"
  > = {
    readDefaultBranchHead: async () => ({
      ok: true,
      value: checks.head ?? null,
    }),
    readMergeCheckStates: async (_fullName, shas) => {
      asked.push(...shas);
      return {
        ok: true,
        value: new Map(
          shas
            .filter((sha) => sha === MERGE_COMMIT)
            .map((sha) => [sha, checks.state]),
        ),
      };
    },
  };
  const watch = createWatchMergedPullRequests({
    store: createSqlitePostMergeWatchStore(db),
    products: world.products,
    github,
    clock: { now: () => WATCHED_AT },
    isStopped: () => false,
    log: () => undefined,
    onError: (error) => {
      throw error;
    },
  });
  return { watch, asked };
}

describe("a merged pull request, from the sync to the check after the merge", () => {
  test("waits for the checks of the merge commit that the sync wrote", async () => {
    const world = inReview();
    await buildSync(world)();
    const { watch, asked } = buildWatch(world, { state: "pending" });

    await watch();

    expect([world.items.findById("item-a")?.status, asked]).toEqual([
      "merge_checking",
      [MERGE_COMMIT],
    ]);
  });

  test("finishes the item once the checks of that commit pass", async () => {
    const world = inReview();
    await buildSync(world)();
    const { watch } = buildWatch(world, { state: "success" });

    await watch();

    expect(world.items.findById("item-a")?.status).toBe("done");
  });

  test("records the failure of the checks of that commit", async () => {
    const world = inReview();
    await buildSync(world)();
    const { watch } = buildWatch(world, { state: "failure" });

    await watch();

    expect(createSqlitePostMergeWatchStore(db).findRecord("item-a")?.ci).toBe(
      "failed",
    );
  });

  test("leaves the item in the wait for a person after a failed check", async () => {
    const world = inReview();
    await buildSync(world)();
    const { watch } = buildWatch(world, { state: "failure" });

    await watch();

    expect(world.items.findById("item-a")?.status).toBe("merge_checking");
  });

  test("counts the failed checks of the merge in the metrics", async () => {
    const world = inReview();
    await buildSync(world)();
    const { watch } = buildWatch(world, { state: "failure" });
    await watch();

    const metrics = createGetMetrics({
      source: createSqliteMetricsSource(db),
    })({ since: AT, until: null });

    expect(metrics.postMergeCiFailures).toEqual({
      numerator: 1,
      denominator: 1,
    });
  });

  test("finishes the item when the checks of that commit pass after they failed", async () => {
    const world = inReview();
    await buildSync(world)();
    await buildWatch(world, { state: "failure" }).watch();

    await buildWatch(world, { state: "success" }).watch();

    expect(world.items.findById("item-a")?.status).toBe("done");
  });

  test("finishes the item when a later commit passes, and still counts the failure in the metrics", async () => {
    const world = inReview();
    await buildSync(world)();
    await buildWatch(world, { state: "failure" }).watch();

    await buildWatch(world, {
      state: "failure",
      head: { state: "success", containsCommit: true },
    }).watch();

    const metrics = createGetMetrics({
      source: createSqliteMetricsSource(db),
    })({ since: AT, until: null });
    expect([
      world.items.findById("item-a")?.status,
      metrics.postMergeCiFailures,
    ]).toEqual(["done", { numerator: 1, denominator: 1 }]);
  });

  test("counts the merge as passed in the metrics when its checks pass after they failed", async () => {
    const world = inReview();
    await buildSync(world)();
    await buildWatch(world, { state: "failure" }).watch();
    await buildWatch(world, { state: "success" }).watch();

    const metrics = createGetMetrics({
      source: createSqliteMetricsSource(db),
    })({ since: AT, until: null });

    expect(metrics.postMergeCiFailures).toEqual({
      numerator: 0,
      denominator: 1,
    });
  });

  test("counts the merge as passed when its failed checks were cancelled in a rerun and the head that contains it passed", async () => {
    const world = inReview();
    await buildSync(world)();
    await buildWatch(world, { state: "failure" }).watch();
    await buildWatch(world, {
      state: "cancelled",
      head: { state: "success", containsCommit: true },
    }).watch();

    const metrics = createGetMetrics({
      source: createSqliteMetricsSource(db),
    })({ since: AT, until: null });

    expect([
      world.items.findById("item-a")?.status,
      metrics.postMergeCiFailures,
    ]).toEqual(["done", { numerator: 0, denominator: 1 }]);
  });

  test("leaves the item waiting when the checks of that commit were cancelled and the head is not known", async () => {
    const world = inReview();
    await buildSync(world)();
    const { watch } = buildWatch(world, { state: "cancelled" });

    await watch();

    expect(createSqlitePostMergeWatchStore(db).findRecord("item-a")?.ci).toBe(
      null,
    );
  });

  test("finishes the item when the checks of that commit were cancelled and the head that contains it passed", async () => {
    const world = inReview();
    await buildSync(world)();
    const { watch } = buildWatch(world, {
      state: "cancelled",
      head: { state: "success", containsCommit: true },
    });

    await watch();

    expect(world.items.findById("item-a")?.status).toBe("done");
  });
});
