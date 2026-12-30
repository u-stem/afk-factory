import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createFinishReviewItemsOfPullRequest } from "@/server/application/finish-review-items-of-pull-request";
import { createFixRereviewWaits } from "@/server/application/fix-rereview-waits";
import type { FixRereviewStore } from "@/server/application/ports/fix-rereview-store";
import type {
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { PullRequestSnapshot } from "@/server/application/ports/github-review-pull-requests";
import type { PullRequestStatus } from "@/server/application/ports/pull-request-host";
import type { RunRepository } from "@/server/application/ports/run-repository";
import { createRequestRereview } from "@/server/application/request-rereview";
import { createResolveReviewOrigin } from "@/server/application/resolve-review-origin";
import { createStartFixRereviews } from "@/server/application/start-fix-rereviews";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import {
  FINDING_FIX_LIMIT,
  type ReviewReport,
} from "@/server/domain/pull-request-review";
import type { NewWorkItem } from "@/server/domain/work-item";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteFixRereviewStore } from "@/server/infrastructure/db/sqlite-fix-rereview-store";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqliteReviewHandoffStore } from "@/server/infrastructure/db/sqlite-review-handoff-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const START = new Date("2026-12-11T09:00:00.000Z");
const FIX_FINISHED = new Date("2026-12-11T10:00:00.000Z");
const HEAD = "a".repeat(40);
const PUSHED = "b".repeat(40);
const MOVED = "c".repeat(40);
const RESOLVED = "d".repeat(40);

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({ id: "p1", name: "Blog", createdAt: START, updatedAt: START });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/blog",
    githubId: "R_1",
    createdAt: START,
  });
  db.run(
    sql`INSERT INTO github_pull_requests (github_node_id, repository_full_name, repository_github_id, number, url, trigger, disposition, decided_at) VALUES ('PR_1', 'acme/blog', 'R_1', 1, 'https://github.com/acme/blog/pull/1', 'label', 'added', ${START.getTime()})`,
  );
});

afterEach(() => {
  db.$client.close();
});

function report(): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "The change reads the cache twice.",
    findings: [
      {
        path: "src/cache.ts",
        line: 12,
        label: "imo",
        depth: null,
        aspect: null,
        title: "Reads twice",
        body: "The second read can be stale.",
        checked: [],
      },
    ],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: HEAD,
    mode: "executing",
    executed: true,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
  };
}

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
    createdAt: START,
    updatedAt: START,
    ...overrides,
  };
}

// ファクトリーが PR を作った確認待ちのタスクと、確認待ちのレビューのタスクと、指摘を運んで push した修正の実行を足す。
// タスクの ID は `origin` と `review`。レビューの実行は `run-review-1`、修正の実行は `run-fix`。
function seed(
  options: {
    readonly reviewId?: string;
    readonly pullRequestId?: string;
    readonly number?: number;
    /** 指摘がレビューした先頭。元のタスクが最後に push したコミットと同じでなければ、渡せない。 */
    readonly reviewedHead?: string;
  } = {},
) {
  const reviewId = options.reviewId ?? "review";
  const pullRequestId = options.pullRequestId ?? "PR_1";
  const reviewedHead = options.reviewedHead ?? HEAD;
  if (pullRequestId !== "PR_1") {
    db.run(
      sql`INSERT INTO github_pull_requests (github_node_id, repository_full_name, repository_github_id, number, url, trigger, disposition, decided_at) VALUES (${pullRequestId}, 'acme/blog', 'R_1', ${options.number ?? 2}, 'https://github.com/acme/blog/pull/2', 'label', 'added', ${START.getTime()})`,
    );
  }
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  if (items.findById("origin") === undefined) {
    items.add(workItem("origin"));
    runs.add({
      id: "run-origin",
      workItemId: "origin",
      attempt: 1,
      repository: "acme/blog",
      repositoryId: "R_1",
      branch: "feature/origin",
      startedAt: new Date(START.getTime() - 3_600_000),
      extensionRepository: null,
      extensionSha: null,
    });
    runs.update("run-origin", {
      result: "succeeded",
      prNumber: 1,
      prUrl: "https://github.com/acme/blog/pull/1",
      pushedSha: HEAD,
    });
  }
  items.add(
    workItem(reviewId, {
      kind: "review",
      source: "github_pull_request",
      status: "reported",
    }),
  );
  db.run(
    sql`UPDATE github_pull_requests SET work_item_id = ${reviewId} WHERE github_node_id = ${pullRequestId}`,
  );
  const reviewRunId = `run-${reviewId}-1`;
  runs.add({
    id: reviewRunId,
    workItemId: reviewId,
    attempt: 1,
    repository: "acme/blog",
    branch: `chore/afk-${reviewId}`,
    startedAt: new Date(START.getTime() - 60_000),
    extensionRepository: null,
    extensionSha: null,
  });
  runs.update(reviewRunId, {
    result: "succeeded",
    finishedAt: START,
    reviewReport: report(),
  });
  db.run(
    sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at) VALUES (${`record-${reviewRunId}`}, ${reviewRunId}, ${pullRequestId}, ${HEAD}, 'me', ${HEAD}, 'executing', 'label', 'others', 1, ${START.getTime()})`,
  );
  const fixId = `run-fix-${reviewId}`;
  createSqliteReviewHandoffStore(db).handOff({
    runId: reviewRunId,
    pullRequestId,
    workItemId: "origin",
    originRunId: "run-origin",
    reviewedHeadSha: reviewedHead,
    entries: [
      {
        id: `entry-${reviewId}`,
        kind: "review_finding",
        body: "Body",
        github: null,
        finding: {
          reviewRunId,
          index: 0,
          reviewedHeadSha: reviewedHead,
          label: "imo",
          depth: null,

          path: "src/cache.ts",
          line: 12,
          title: "Reads twice",
        },
      },
    ],
    carried: [],
    newRequestId: `request-${reviewId}`,
    maxEntries: 50,
    roundLimit: FINDING_FIX_LIMIT,
    at: START,
  });
  runs.add({
    id: fixId,
    workItemId: "origin",
    attempt: 2,
    repository: "acme/blog",
    branch: "feature/origin",
    startedAt: new Date(START.getTime() + 60_000),
    extensionRepository: null,
    extensionSha: null,
  });
  runs.update(fixId, {
    result: "succeeded",
    pushedSha: PUSHED,
    finishedAt: FIX_FINISHED,
  });
  // 修正の実行は、PR を作った実行を指す。ファクトリーが最後に push したコミットは、この指す先から引く。
  db.run(sql`UPDATE runs SET origin_run_id = 'run-origin' WHERE id = ${fixId}`);
  db.run(
    sql`UPDATE change_requests SET run_id = ${fixId} WHERE id = ${`request-${reviewId}`}`,
  );
  return { reviewRunId, fixId };
}

// 修正の後に、ファクトリーの衝突の解消だけの実行が、`headSha` から `pushedSha` へ PR の先頭を進めたことにする。
function addResolution(headSha: string, pushedSha: string) {
  const id = `run-resolution-${pushedSha.slice(0, 1)}`;
  createSqliteRunRepository(db).add({
    id,
    workItemId: "origin",
    attempt: 3,
    repository: "acme/blog",
    branch: "feature/origin",
    startedAt: FIX_FINISHED,
    extensionRepository: null,
    extensionSha: null,
  });
  createSqliteRunRepository(db).update(id, {
    result: "succeeded",
    prNumber: 1,
    conflictHeadSha: headSha,
    pushedSha,
    finishedAt: FIX_FINISHED,
  });
  db.run(sql`UPDATE runs SET origin_run_id = 'run-origin' WHERE id = ${id}`);
  db.run(
    sql`INSERT INTO change_requests (id, work_item_id, origin_run_id, requested_at, run_id) VALUES (${`request-${id}`}, 'origin', 'run-origin', 1, ${id})`,
  );
  db.run(
    sql`INSERT INTO change_request_entries (id, change_request_id, position, kind, body) VALUES (${`entry-${id}`}, ${`request-${id}`}, 0, 'auto_conflict', 'Resolve')`,
  );
}

function snapshot(
  overrides: Partial<PullRequestSnapshot> = {},
): PullRequestSnapshot {
  return {
    viewerId: "U_me",
    viewerLogin: "me",
    id: "PR_1",
    state: "open",
    authorId: "U_me",
    isCrossRepository: false,
    headSha: PUSHED,
    baseRefName: "main",
    repositoryId: "R_1",
    repositoryName: "acme/blog",
    bodyEditedByOther: false,
    titleEditedByOther: false,
    labels: ["afk-agent"],
    events: [
      {
        kind: "labeled",
        label: "afk-agent",
        at: new Date("2026-12-09T09:00:00.000Z"),
        actor: { kind: "user", id: "U_me" },
        labelUpdatedAt: new Date("2026-12-01T00:00:00.000Z"),
      },
    ],
    ...overrides,
  };
}

function openStatus(
  overrides: Partial<Extract<PullRequestStatus, { state: "open" }>> = {},
): PullRequestStatus {
  return {
    state: "open",
    mergeable: "mergeable",
    baseRefName: "main",
    headSha: PUSHED,
    approved: false,
    autoMerge: false,
    ...overrides,
  };
}

type World = {
  settings: FactorySettings;
  snapshot: () => GithubAnswer<PullRequestSnapshot | null>;
  status: () => PullRequestStatus | undefined;
  /** PR を読む間に呼ぶ。待っている間に状況が変わったことを、まねる。 */
  duringRead: () => void;
  reads: number;
  statusReads: number;
  logs: string[];
  errors: unknown[];
  /** 書かずに数えた例外。 */
  counted: unknown[];
  mayStart: number;
  now: Date;
};

// 保存先は、本物の SQLite を使う。GitHub と設定と時計だけを、偽物にする。
function fileChange(path: string): TreeDiffEntry {
  return {
    status: "M",
    path,
    oldMode: "100644",
    newMode: "100644",
    oldOid: "1".repeat(40),
    newOid: "2".repeat(40),
    added: 1,
    deleted: 1,
  };
}

function setUp(
  overrides: {
    readonly store?: Partial<FixRereviewStore>;
    /** タスクの読み出しを、偽物にする。 */
    readonly workItems?: { readonly findById: () => undefined };
    /** 衝突の解消の記録の読み出しを、偽物にする。 */
    readonly runs?: Pick<RunRepository, "listConflictResolutions">;
    /** 修正が変えたファイルの読み出し。省くと、文書だけを変えた。 */
    readonly treeDiff?: GitWorkspace["treeDiff"];
    /** 変わったテストのファイルの中身の読み出し。省くと、空の文を返す。 */
    readonly readBlob?: GitWorkspace["readBlob"];
    /** 修正の差分の文の読み出し。省くと、空の文を返す。 */
    readonly textDiff?: GitWorkspace["textDiff"];
  } = {},
) {
  const world: World = {
    settings: {
      ...DEFAULT_FACTORY_SETTINGS,
      pullRequestReview: true,
      reviewFindingFix: true,
    },
    snapshot: () => ({ ok: true, value: snapshot() }),
    status: () => openStatus(),
    duringRead: () => {},
    reads: 0,
    statusReads: 0,
    logs: [],
    errors: [],
    counted: [],
    mayStart: 0,
    now: new Date(FIX_FINISHED.getTime() + 60_000),
  };
  const store = { ...createSqliteFixRereviewStore(db), ...overrides.store };
  const waits = createFixRereviewWaits();
  const run = createStartFixRereviews({
    settings: { get: () => world.settings },
    store,
    waits,
    workItems: overrides.workItems ?? createSqliteWorkItemRepository(db),
    runs: overrides.runs ?? createSqliteRunRepository(db),
    products: createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }),
    github: {
      readPullRequest: async () => {
        world.reads += 1;
        const answer = world.snapshot();
        world.duringRead();
        return answer;
      },
    },
    pullRequests: {
      state: async () => {
        world.statusReads += 1;
        return world.status();
      },
    },
    git: {
      treeDiff: overrides.treeDiff ?? (async () => [fileChange("docs/a.md")]),
      readBlob:
        overrides.readBlob ?? (async () => ({ kind: "text", text: "" })),
      textDiff: overrides.textDiff ?? (async () => ""),
    },
    clock: { now: () => world.now },
    onMayStart: () => {
      world.mayStart += 1;
    },
    log: (message) => world.logs.push(message),
    onError: (error) => world.errors.push(error),
    countError: (error) => world.counted.push(error),
  });
  return { world, run, waits };
}

function decision(reviewRunId: string) {
  return db.values(
    sql`SELECT fix_rereview_outcome, fix_rereview_run_id FROM review_handoffs WHERE run_id = ${reviewRunId}`,
  );
}

function reviewItemStatus() {
  return db.values(sql`SELECT status FROM work_items WHERE id = 'review'`);
}

describe("starting a re-review after a fix", () => {
  test("moves the review item back to todo and records the decision", async () => {
    const { reviewRunId, fixId } = seed();
    const { run } = setUp();

    await run();

    expect([reviewItemStatus(), decision(reviewRunId)]).toEqual([
      [["todo"]],
      [["started", fixId]],
    ]);
  });

  test("marks the pull request as waiting for a re-review after a fix", async () => {
    seed();
    const { run } = setUp();

    await run();

    expect(
      db.values(
        sql`SELECT rereview_trigger FROM github_pull_requests WHERE github_node_id = 'PR_1'`,
      ),
    ).toEqual([["fix"]]);
  });

  test("prompts the check to start and says so in the log", async () => {
    seed();
    const { world, run } = setUp();

    await run();

    expect([world.mayStart, world.logs]).toEqual([
      1,
      [
        "Started a re-review of the pull request acme/blog#1 after the fix of 1 finding(s)",
      ],
    ]);
  });

  test("starts only once when it runs again", async () => {
    seed();
    const { world, run } = setUp();
    await run();
    db.run(sql`UPDATE work_items SET status = 'reported' WHERE id = 'review'`);

    await run();

    expect([world.mayStart, world.reads]).toEqual([1, 1]);
  });

  test("starts after two conflict resolutions moved the head on from the fix", async () => {
    const { reviewRunId, fixId } = seed();
    addResolution(PUSHED, RESOLVED);
    addResolution(RESOLVED, MOVED);
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });

    await run();

    expect([reviewItemStatus(), decision(reviewRunId)]).toEqual([
      [["todo"]],
      [["started", fixId]],
    ]);
  });

  test("does not touch the consent of the label", async () => {
    seed();
    db.run(
      sql`UPDATE github_pull_requests SET head_sha_at_label = ${HEAD} WHERE github_node_id = 'PR_1'`,
    );
    const { run } = setUp();

    await run();

    expect(
      db.values(
        sql`SELECT head_sha_at_label FROM github_pull_requests WHERE github_node_id = 'PR_1'`,
      ),
    ).toEqual([[HEAD]]);
  });

  test("does nothing and asks GitHub nothing while the review is off", async () => {
    seed();
    const { world, run } = setUp();
    world.settings = { ...world.settings, pullRequestReview: false };

    await run();

    expect([world.reads, reviewItemStatus(), decision("run-review-1")]).toEqual(
      [0, [["reported"]], [[null, null]]],
    );
  });

  test("does nothing for a finding whose fix run has not pushed", async () => {
    seed();
    db.run(sql`UPDATE runs SET pushed_sha = NULL WHERE id = 'run-fix-review'`);
    const { world, run } = setUp();

    await run();

    expect(world.reads).toBe(0);
  });
});

describe("skipping the re-review after a light fix", () => {
  // 指摘を `nits` だけにし、修正の実行が直したと答えたことにする。
  function seedNits() {
    const seeded = seed();
    createSqliteRunRepository(db).update(seeded.reviewRunId, {
      reviewReport: {
        ...report(),
        findings: report().findings.map((finding) => ({
          ...finding,
          label: "nits",
        })),
      },
    });
    db.run(sql`UPDATE change_request_entries SET reply_kind = 'fix'`);
    return seeded;
  }

  test("finishes the review item and records the decision", async () => {
    const { reviewRunId, fixId } = seedNits();
    const { run } = setUp();

    await run();

    expect({
      status: reviewItemStatus(),
      decision: decision(reviewRunId),
    }).toEqual({ status: [["done"]], decision: [["nits_fixed", fixId]] });
  });

  test("reads the changes from the reviewed head to the pushed commit", async () => {
    seedNits();
    const reads: unknown[] = [];
    const { run } = setUp({
      treeDiff: async (...args) => {
        reads.push(args);
        return [fileChange("docs/a.md")];
      },
    });

    await run();

    expect(reads).toEqual([["acme/blog", report().headSha, PUSHED]]);
  });

  test("starts the re-review when the fix changed code", async () => {
    const { reviewRunId, fixId } = seedNits();
    const { run } = setUp({ treeDiff: async () => [fileChange("src/a.ts")] });

    await run();

    expect(decision(reviewRunId)).toEqual([["started", fixId]]);
  });

  test.each([
    ["adds a test", 'test("a", () => {});', "nits_fixed"],
    ["skips a test", 'test.skip("a", () => {});', "started"],
  ])(
    "reads the changed test files when the fix %s",
    async (_case, blobText, expected) => {
      const { reviewRunId, fixId } = seedNits();
      const { run } = setUp({
        treeDiff: async () => [
          {
            ...fileChange("src/a.small.test.ts"),
            status: "A",
            oldOid: null,
            deleted: 0,
          },
        ],
        readBlob: async () => ({ kind: "text", text: blobText }),
      });

      await run();

      expect(decision(reviewRunId)).toEqual([[expected, fixId]]);
    },
  );

  test("starts the re-review when the fix hides a character in a document", async () => {
    const { reviewRunId, fixId } = seedNits();
    const { run } = setUp({
      textDiff: async (_repository, from, to) =>
        from === report().headSha && to === PUSHED
          ? "+++ b/docs/a.md\n@@ -0,0 +1 @@\n+a\u200b\n"
          : "",
    });

    await run();

    expect(decision(reviewRunId)).toEqual([["started", fixId]]);
  });

  test("starts the re-review when the diff does not show the document that the fix changed", async () => {
    const { reviewRunId, fixId } = seedNits();
    const { run } = setUp({
      treeDiff: async () => [
        { ...fileChange("docs/a.md"), added: null, deleted: null },
      ],
    });

    await run();

    expect(decision(reviewRunId)).toEqual([["started", fixId]]);
  });

  test("starts the re-review and reports the error when a test file cannot be read", async () => {
    const { reviewRunId, fixId } = seedNits();
    const { world, run } = setUp({
      treeDiff: async () => [
        { ...fileChange("src/a.small.test.ts"), deleted: 0 },
      ],
      readBlob: async () => {
        throw new Error("git failed");
      },
    });

    await run();

    expect([decision(reviewRunId), world.errors.map(String)]).toEqual([
      [["started", fixId]],
      ["Error: git failed"],
    ]);
  });

  test("reads no changes when the findings alone require the re-review", async () => {
    seed();
    let reads = 0;
    const { run } = setUp({
      treeDiff: async () => {
        reads += 1;
        return [fileChange("docs/a.md")];
      },
    });

    await run();

    expect(reads).toBe(0);
  });

  test("starts the re-review and reports the error when the changes cannot be read", async () => {
    const { reviewRunId, fixId } = seedNits();
    const { world, run } = setUp({
      treeDiff: async () => {
        throw new Error("git failed");
      },
    });

    await run();

    expect([decision(reviewRunId), world.errors.map(String)]).toEqual([
      [["started", fixId]],
      ["Error: git failed"],
    ]);
  });

  test("starts the re-review when another fix pushed while the changes were read", async () => {
    const { reviewRunId, fixId } = seedNits();
    const { run } = setUp({
      treeDiff: async () => {
        db.run(sql`UPDATE runs SET pushed_sha = ${MOVED} WHERE id = ${fixId}`);
        return [fileChange("docs/a.md")];
      },
    });

    await run();

    expect(decision(reviewRunId)).toEqual([["started", fixId]]);
  });

  test("prompts no check to start and says so in the log", async () => {
    seedNits();
    const { world, run } = setUp();

    await run();

    expect({ mayStart: world.mayStart, logs: world.logs }).toEqual({
      mayStart: 0,
      logs: [
        "Finished the review of the pull request acme/blog#1 without a re-review: the fix of 1 finding(s) changed only documents and tests",
      ],
    });
  });

  test("starts the re-review when a conflict resolution moved the head after the fix", async () => {
    const { reviewRunId, fixId } = seedNits();
    addResolution(PUSHED, MOVED);
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });

    await run();

    expect({
      status: reviewItemStatus(),
      decision: decision(reviewRunId),
    }).toEqual({ status: [["todo"]], decision: [["started", fixId]] });
  });

  test("still refuses when the head is not the commit the fix run pushed", async () => {
    const { reviewRunId } = seedNits();
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });

    await run();

    expect({
      status: reviewItemStatus(),
      outcome: decision(reviewRunId)[0]?.[0],
    }).toEqual({ status: [["reported"]], outcome: "head_moved" });
  });

  test("writes no log when the item was moved before the write", async () => {
    seedNits();
    const { world, run } = setUp({
      store: { finishWithoutRereview: () => "item_moved" },
    });

    await run();

    expect(world.logs).toEqual([]);
  });

  test("does not finish the item again after a person asked for the re-review", async () => {
    const { reviewRunId, fixId } = seedNits();
    const { world, run } = setUp();
    await run();
    const store = createSqliteFixRereviewStore(db);
    const ask = createRequestRereview({
      settings: { get: () => world.settings },
      store,
      workItems: createSqliteWorkItemRepository(db),
      runs: createSqliteRunRepository(db),
      products: createSqliteProductRepository(db, {
        clock: systemClock,
        entry: "api",
      }),
      github: { readPullRequest: async () => world.snapshot() },
      pullRequests: { state: async () => world.status() },
      clock: { now: () => world.now },
      onMayStart: () => {},
      log: () => {},
    });

    const asked = await ask("review");
    // 再レビューの実行が、着手待ちのタスクを確認待ちまで進めた後の回でも、同じ記録で省かない。
    db.run(sql`UPDATE work_items SET status = 'reported' WHERE id = 'review'`);
    await run();

    expect({
      asked,
      status: reviewItemStatus(),
      decision: decision(reviewRunId),
    }).toEqual({
      asked: { ok: true },
      status: [["reported"]],
      decision: [["started", fixId]],
    });
  });
});

describe("refusing to start a re-review after a fix", () => {
  async function refusedWith(
    prepare: (world: World) => void,
  ): Promise<{ outcome: unknown; status: unknown; logs: string[] }> {
    seed();
    const { world, run } = setUp();
    prepare(world);

    await run();

    return {
      outcome: decision("run-review-1")[0]?.[0],
      status: reviewItemStatus(),
      logs: world.logs,
    };
  }

  test("the finding fix switch is off", async () => {
    const result = await refusedWith((world) => {
      world.settings = { ...world.settings, reviewFindingFix: false };
    });

    expect(result).toEqual({
      outcome: "setting_off",
      status: [["reported"]],
      logs: [
        "Did not start a re-review of the pull request acme/blog#1 after the fix: setting_off",
      ],
    });
  });

  test("the review item is done", async () => {
    const result = await refusedWith(() => {
      db.run(sql`UPDATE work_items SET status = 'done' WHERE id = 'review'`);
    });

    expect(result.outcome).toBe("review_closed");
  });

  test("the review item is canceled", async () => {
    const result = await refusedWith(() => {
      db.run(
        sql`UPDATE work_items SET status = 'canceled' WHERE id = 'review'`,
      );
    });

    expect(result.outcome).toBe("review_closed");
  });

  test("a newer review run exists", async () => {
    const result = await refusedWith(() => {
      createSqliteRunRepository(db).add({
        id: "run-review-2",
        workItemId: "review",
        attempt: 2,
        repository: "acme/blog",
        branch: "chore/afk-2",
        startedAt: new Date(START.getTime() + 1000),
        extensionRepository: null,
        extensionSha: null,
      });
    });

    expect(result.outcome).toBe("review_superseded");
  });

  test.each(["done", "canceled", "failed"])(
    "the origin item is %s",
    async (status) => {
      const result = await refusedWith(() => {
        db.run(
          sql`UPDATE work_items SET status = ${status} WHERE id = 'origin'`,
        );
      });

      expect(result.outcome).toBe("origin_ended");
    },
  );

  test("the window of three days passed after the fix run", async () => {
    const result = await refusedWith((world) => {
      world.now = new Date(FIX_FINISHED.getTime() + POST_WINDOW_MS + 1);
    });

    expect(result.outcome).toBe("window_expired");
  });

  test("GitHub does not return the pull request", async () => {
    const result = await refusedWith((world) => {
      world.snapshot = () => ({ ok: true, value: null });
    });

    expect(result.outcome).toBe("pull_request_unreadable");
  });

  test("the pull request was closed", async () => {
    const result = await refusedWith((world) => {
      world.snapshot = () => ({
        ok: true,
        value: snapshot({ state: "closed" }),
      });
    });

    expect(result.outcome).toBe("pull_request_closed");
  });

  test("the pull request was merged between the two reads", async () => {
    const result = await refusedWith((world) => {
      world.status = () => ({ state: "merged" });
    });

    expect(result.outcome).toBe("pull_request_closed");
  });

  test("the label was removed", async () => {
    const result = await refusedWith((world) => {
      world.snapshot = () => ({
        ok: true,
        value: snapshot({ labels: [] }),
      });
    });

    expect(result.outcome).toBe("label_missing");
  });

  test("someone else put the label on", async () => {
    const result = await refusedWith((world) => {
      world.snapshot = () => ({
        ok: true,
        value: snapshot({
          events: [
            {
              kind: "labeled",
              label: "afk-agent",
              at: new Date("2026-12-09T09:00:00.000Z"),
              actor: { kind: "user", id: "U_other" },
              labelUpdatedAt: new Date("2026-12-01T00:00:00.000Z"),
            },
          ],
        }),
      });
    });

    expect(result.outcome).toBe("label_not_yours");
  });

  test("the review item cannot be found, so no label can be checked", async () => {
    seed();
    const { run } = setUp({ workItems: { findById: () => undefined } });

    await run();

    expect(decision("run-review-1")[0]?.[0]).toBe("label_missing");
  });

  test("the head is not the commit the fix run pushed", async () => {
    const result = await refusedWith((world) => {
      world.snapshot = () => ({
        ok: true,
        value: snapshot({ headSha: MOVED }),
      });
    });

    expect(result.outcome).toBe("head_moved");
  });

  test("a person pushed after a conflict resolution", async () => {
    const result = await refusedWith((world) => {
      addResolution(PUSHED, RESOLVED);
      world.snapshot = () => ({
        ok: true,
        value: snapshot({ headSha: MOVED }),
      });
    });

    expect(result.outcome).toBe("head_moved");
  });

  test("the pull request is approved", async () => {
    const result = await refusedWith((world) => {
      world.status = () => openStatus({ approved: true });
    });

    expect(result.outcome).toBe("approved");
  });

  test("auto-merge is set", async () => {
    const result = await refusedWith((world) => {
      world.status = () => openStatus({ autoMerge: true });
    });

    expect(result.outcome).toBe("auto_merge");
  });

  test("starts nothing when it refuses", async () => {
    seed();
    const { world, run } = setUp();
    world.status = () => openStatus({ approved: true });

    await run();

    expect(world.mayStart).toBe(0);
  });

  test("keeps the reason of the first refusal when it runs again", async () => {
    seed();
    const { world, run } = setUp();
    world.status = () => openStatus({ approved: true });
    await run();
    world.status = () => openStatus();

    await run();

    expect([decision("run-review-1")[0]?.[0], world.reads]).toEqual([
      "approved",
      1,
    ]);
  });

  test("writes no log when the decision was written by someone else", async () => {
    seed();
    const { world, run } = setUp({ store: { refuse: () => false } });
    world.settings = { ...world.settings, reviewFindingFix: false };

    await run();

    expect(world.logs).toEqual([]);
  });
});

describe("the review item finished because the pull request of the origin item ended", () => {
  // 元のタスクが PR の終わりを取り込んだ直後に、レビューのタスクを終わらせる(5分ごとの回を待たない)。
  function finishReviewItems(state: "closed" | "merged") {
    const items = createSqliteWorkItemRepository(db);
    const runs = createSqliteRunRepository(db);
    const origin = runs.findById("run-origin");
    if (origin === undefined) throw new Error("No origin run");
    createFinishReviewItemsOfPullRequest({
      workItems: items,
      pullRequests: createSqlitePullRequestIntakeStore(db),
      reviews: createResolveReviewOrigin({
        repository: items,
        runs,
        pullRequests: createSqlitePullRequestIntakeStore(db),
        issues: createSqliteIssueIntakeStore(db, () => {}),
        products: createSqliteProductRepository(db, {
          clock: systemClock,
          entry: "api",
        }),
      }),
      clock: { now: () => FIX_FINISHED },
      log: () => {},
      onError: (error) => {
        throw error;
      },
    })(origin, state);
  }

  test.each(["closed", "merged"] as const)(
    "refuses with review_closed and never starts when the pull request was %s",
    async (state) => {
      seed();
      finishReviewItems(state);
      const { world, run } = setUp();

      await run();

      expect([
        reviewItemStatus(),
        decision("run-review-1")[0]?.[0],
        world.reads,
        world.mayStart,
      ]).toEqual([[["done"]], "review_closed", 0, 0]);
    },
  );
});

describe("waiting to start a re-review after a fix", () => {
  async function waitedWith(prepare: (world: World) => void) {
    seed();
    const { world, run } = setUp();
    prepare(world);

    await run();

    return {
      outcome: decision("run-review-1"),
      status: reviewItemStatus(),
      mayStart: world.mayStart,
    };
  }

  const WAITING = {
    outcome: [[null, null]],
    status: [["reported"]],
    mayStart: 0,
  };

  test("while the review item is running", async () => {
    const result = await waitedWith(() => {
      db.run(sql`UPDATE work_items SET status = 'running' WHERE id = 'review'`);
    });

    expect(result).toEqual({ ...WAITING, status: [["running"]] });
  });

  test.each(["todo", "running", "paused", "awaiting_input"])(
    "while the origin item is %s",
    async (status) => {
      const result = await waitedWith(() => {
        db.run(
          sql`UPDATE work_items SET status = ${status} WHERE id = 'origin'`,
        );
      });

      expect(result).toEqual(WAITING);
    },
  );

  test("while the origin item is running, without asking GitHub", async () => {
    seed();
    const { world, run } = setUp();
    db.run(sql`UPDATE work_items SET status = 'running' WHERE id = 'origin'`);

    await run();

    expect(world.reads).toBe(0);
  });

  test("while the person who put the label on cannot be verified", async () => {
    const result = await waitedWith((world) => {
      world.snapshot = () => ({
        ok: true,
        value: snapshot({ events: [] }),
      });
    });

    expect(result).toEqual(WAITING);
  });

  test("while the approval cannot be read", async () => {
    const result = await waitedWith((world) => {
      world.status = () => openStatus({ approved: null });
    });

    expect(result).toEqual(WAITING);
  });

  test("while the auto-merge setting cannot be read", async () => {
    const result = await waitedWith((world) => {
      world.status = () => openStatus({ autoMerge: null });
    });

    expect(result).toEqual(WAITING);
  });

  test("while the state of the pull request cannot be read", async () => {
    const result = await waitedWith((world) => {
      world.status = () => undefined;
    });

    expect(result).toEqual(WAITING);
  });

  describe("says why it waits", () => {
    async function reasonWith(prepare: (world: World) => void) {
      seed();
      const { world, run, waits } = setUp();
      prepare(world);

      await run();

      return waits.reasonOf("run-review-1");
    }

    test("when the person who put the label on cannot be verified", async () => {
      const reason = await reasonWith((world) => {
        world.snapshot = () => ({
          ok: true,
          value: snapshot({ events: [] }),
        });
      });

      expect(reason).toBe("label_unverified");
    });

    test("when the approval cannot be read", async () => {
      const reason = await reasonWith((world) => {
        world.status = () => openStatus({ approved: null });
      });

      expect(reason).toBe("state_unreadable");
    });

    test("when the auto-merge setting cannot be read", async () => {
      const reason = await reasonWith((world) => {
        world.status = () => openStatus({ autoMerge: null });
      });

      expect(reason).toBe("state_unreadable");
    });

    test("when the state of the pull request cannot be read", async () => {
      const reason = await reasonWith((world) => {
        world.status = () => undefined;
      });

      expect(reason).toBe("state_unreadable");
    });

    test("not at all while the review item is running", async () => {
      const reason = await reasonWith(() => {
        db.run(
          sql`UPDATE work_items SET status = 'running' WHERE id = 'review'`,
        );
      });

      expect(reason).toBeUndefined();
    });

    test("not at all while GitHub fails to answer", async () => {
      const reason = await reasonWith((world) => {
        world.snapshot = () => ({ ok: false, failure: "gh_timeout" });
      });

      expect(reason).toBeUndefined();
    });

    test("and forgets the reason once the re-review started", async () => {
      seed();
      const { world, run, waits } = setUp();
      world.status = () => undefined;
      await run();
      world.status = () => openStatus();

      await run();

      expect(waits.reasonOf("run-review-1")).toBeUndefined();
    });

    test("and replaces the reason when the wait has another reason", async () => {
      seed();
      const { world, run, waits } = setUp();
      world.status = () => undefined;
      await run();
      world.status = () => openStatus();
      world.snapshot = () => ({
        ok: true,
        value: snapshot({ events: [] }),
      });

      await run();

      expect(waits.reasonOf("run-review-1")).toBe("label_unverified");
    });
  });

  test("says so in the log when the state cannot be read", async () => {
    seed();
    const { world, run } = setUp();
    world.status = () => undefined;

    await run();

    expect(world.logs).toEqual([
      "Could not read the state of the pull request acme/blog#1 to start a re-review after the fix",
    ]);
  });

  test("while GitHub fails to answer", async () => {
    seed();
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: false, failure: "gh_timeout" });

    await run();

    expect([world.logs, decision("run-review-1")]).toEqual([
      [
        "Could not read the pull request acme/blog#1 to start a re-review after the fix (gh_timeout)",
      ],
      [[null, null]],
    ]);
  });

  test("stops the round at the rate limit of GitHub", async () => {
    seed();
    seed({
      reviewId: "review-2",
      pullRequestId: "PR_2",
      number: 2,
      reviewedHead: PUSHED,
    });
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: false, failure: "gh_rate_limited" });

    await run();

    expect(world.reads).toBe(1);
  });

  test("goes on to the next finding after another failure", async () => {
    seed();
    seed({
      reviewId: "review-2",
      pullRequestId: "PR_2",
      number: 2,
      reviewedHead: PUSHED,
    });
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: false, failure: "gh_timeout" });

    await run();

    expect(world.reads).toBe(2);
  });
});

describe("a change while the pull request is read", () => {
  test("stops when the review is turned off while it reads", async () => {
    seed();
    const { world, run } = setUp();
    world.duringRead = () => {
      world.settings = { ...world.settings, pullRequestReview: false };
    };

    await run();

    expect([reviewItemStatus(), decision("run-review-1")]).toEqual([
      [["reported"]],
      [[null, null]],
    ]);
  });

  test("refuses when the origin item is done while it reads", async () => {
    seed();
    const { world, run } = setUp();
    world.duringRead = () => {
      db.run(sql`UPDATE work_items SET status = 'done' WHERE id = 'origin'`);
    };

    await run();

    expect([decision("run-review-1")[0]?.[0], reviewItemStatus()]).toEqual([
      "origin_ended",
      [["reported"]],
    ]);
  });

  test("waits when the review item starts running while it reads", async () => {
    seed();
    const { world, run } = setUp();
    world.duringRead = () => {
      db.run(sql`UPDATE work_items SET status = 'running' WHERE id = 'review'`);
    };

    await run();

    expect(decision("run-review-1")).toEqual([[null, null]]);
  });

  test("writes nothing when the decision was written while it reads", async () => {
    seed();
    const { world, run } = setUp();
    world.duringRead = () => {
      db.run(
        sql`UPDATE review_handoffs SET fix_rereview_outcome = 'approved' WHERE run_id = 'run-review-1'`,
      );
    };

    await run();

    expect([world.mayStart, reviewItemStatus()]).toEqual([0, [["reported"]]]);
  });

  test("does not prompt the check when the item was moved before the write", async () => {
    seed();
    const { world, run } = setUp({ store: { start: () => "item_moved" } });

    await run();

    expect([world.mayStart, world.logs]).toEqual([0, []]);
  });

  test("does not prompt the check when the decision was already there", async () => {
    seed();
    const { world, run } = setUp({ store: { start: () => "already" } });

    await run();

    expect(world.mayStart).toBe(0);
  });
});

describe("errors", () => {
  test("decides nothing while the records of the conflict resolutions cannot be read, and starts in a later round", async () => {
    const { reviewRunId, fixId } = seed();
    const failure = new Error("the records are broken");
    let broken = true;
    const { world, run } = setUp({
      runs: {
        listConflictResolutions: () => {
          if (broken) throw failure;
          return [];
        },
      },
    });

    await run();
    const first = [reviewItemStatus(), decision(reviewRunId), world.errors];
    broken = false;
    await run();

    expect({ first, second: decision(reviewRunId) }).toEqual({
      first: [[["reported"]], [[null, null]], [failure]],
      second: [["started", fixId]],
    });
  });

  test("passes the error of one finding on and goes on to the next", async () => {
    seed();
    seed({
      reviewId: "review-2",
      pullRequestId: "PR_2",
      number: 2,
      reviewedHead: PUSHED,
    });
    const { world, run } = setUp();
    let first = true;
    world.snapshot = () => {
      if (first) {
        first = false;
        throw new Error("boom");
      }
      return { ok: true, value: snapshot({ id: "PR_2" }) };
    };

    await run();

    expect([world.errors.length, world.reads]).toEqual([1, 2]);
  });

  test("passes the error of reading the findings on", async () => {
    const failure = new Error("cannot list");
    const { world, run } = setUp({
      store: {
        listUndecided: () => {
          throw failure;
        },
      },
    });

    await run();

    expect(world.errors).toEqual([failure]);
  });

  test("reports a row whose value is not valid once, only counts it in the later rounds, and goes on", async () => {
    seed();
    seed({
      reviewId: "review-2",
      pullRequestId: "PR_2",
      number: 2,
      reviewedHead: PUSHED,
    });
    db.run(sql`UPDATE work_items SET status = 'odd' WHERE id = 'review'`);
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ id: "PR_2" }) });

    await run();
    await run();
    await run();

    expect([world.errors.length, world.counted.length]).toEqual([1, 2]);
  });
});
