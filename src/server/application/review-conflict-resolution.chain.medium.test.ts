import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { carriedEntries } from "@/server/application/carried-entries";
import { createFixRereviewWaits } from "@/server/application/fix-rereview-waits";
import { createHandOffReviewFindings } from "@/server/application/hand-off-review-findings";
import { createPullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { createQueueAutoConflictResolution } from "@/server/application/queue-auto-conflict-resolution";
import { queueEntry } from "@/server/application/queue-change-request";
import { createResolveReviewOrigin } from "@/server/application/resolve-review-origin";
import { createFakeReviewGithub } from "@/server/application/review-github.test-support";
import { createReviewResolutionHold } from "@/server/application/review-resolution-hold";
import { createReviewTextGate } from "@/server/application/review-text-gate";
import {
  createRunWorld,
  PUSHED_COMMIT,
} from "@/server/application/run-world.test-support";
import { createStartFixRereviews } from "@/server/application/start-fix-rereviews";
import { AUTO_CONFLICT_ENTRY_BODY } from "@/server/domain/change-request";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { localNamesOf } from "@/server/domain/local-names";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteFixRereviewStore } from "@/server/infrastructure/db/sqlite-fix-rereview-store";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteReviewHandoffStore } from "@/server/infrastructure/db/sqlite-review-handoff-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { createPostTextPreparer } from "@/server/infrastructure/markdown/post-text-preparer";
import {
  REVIEW_REPORT_FORMAT,
  REVIEW_TRIAGE_FORMAT,
} from "@/server/infrastructure/review-report";
import { systemClock } from "@/server/infrastructure/system-clock";

// 連鎖: レビューの実行が報告を書く -> 指摘を元のタスクの修正に渡す -> 修正の実行が push する
//   -> 衝突の解消の実行が、マージのコミットを push する -> 再レビューが始まる -> 再レビューの指摘を、また修正に渡す。
// 1つの SQLite を、前の段が書いた値のまま次の段に渡す。段の間に、DB への書き込みを挟まない。
// もう1つの連鎖: レビューの実行中に PR が衝突する -> 指摘が元のタスクの修正に渡る -> 修正が push した後に、解消が並ぶ。
// 外への通信、サーバー、エージェントのプロセスは使わない。
//
// ここで確かめるのは、次のとおりである。
// - 修正の push の後に衝突の解消が先頭を進めても、再レビューがコードを動かす方式で始まり、指摘が修正に渡ること
// - 同意した先頭の記録が、変わらないこと
// - 最初のレビューの前に、人の頼んだ修正と衝突の解消が先頭を進めても、同じであること
// - レビューの実行中に衝突が起きても、先に並んでいた解消があっても、指摘が元のタスクに渡ること
// 別のテストが持つもの:
// - 衝突した PR の解消を並べる判断は、auto-conflict-flow.medium.test.ts が持つ

const T0 = new Date("2026-12-11T08:00:00.000Z");
const LABELED_AT = new Date("2026-12-09T09:00:00.000Z");
const HEAD = "a".repeat(40);
const RESOLVED = "f".repeat(40);
const ORIGIN_START = "9".repeat(40);

let db: AppDatabase;
let now: Date;

beforeEach(() => {
  db = openTestDatabase();
  now = T0;
});

afterEach(() => {
  db.$client.close();
});

const LOCAL = localNamesOf(
  {
    data: "/Users/alice/.local/share/afktory",
    login: "/Users/alice/.local/share/afktory/claude",
    source: "/Users/alice/src/afktory",
    home: "/Users/alice",
  },
  "alice",
  { person: "", computers: [] },
);

const SETTINGS = {
  ...DEFAULT_FACTORY_SETTINGS,
  pullRequestReview: true,
  reviewFindingFix: true,
};

const REPORT = {
  summary: "The change reads the cache twice.",
  findings: [
    {
      path: "src/cache.ts",
      line: 12,
      label: "must",
      depth: null,
      title: "Reads twice",
      body: "The second read can be stale.",
    },
  ],
  unverified: [],
};

function inJson(value: unknown): { readonly resultText: string } {
  return { resultText: `\`\`\`json\n${JSON.stringify(value)}\n\`\`\`` };
}

// ファクトリーが PR(番号 1)を作った確認待ちのタスクと、ラベルが付いて足したばかりのレビューのタスク。
function addItems() {
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({ id: "p1", name: "Blog", createdAt: T0, updatedAt: T0 });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/blog",
    githubId: "R_1",
    createdAt: T0,
  });
  createSqliteWorkItemRepository(db).add({
    id: "origin",
    title: "Origin",
    kind: "feature",
    description: "",
    productId: "p1",
    repository: null,
    source: "ui",
    status: "in_review",
    createdAt: T0,
    updatedAt: T0,
  });
  const runs = createSqliteRunRepository(db);
  runs.add({
    id: "run-origin",
    workItemId: "origin",
    attempt: 1,
    repository: "acme/blog",
    repositoryId: "R_1",
    branch: "feature/origin",
    startedAt: new Date(T0.getTime() - 3_600_000),
    extensionRepository: null,
    extensionSha: null,
  });
  runs.update("run-origin", {
    result: "succeeded",
    startSha: ORIGIN_START,
    defaultBranch: "main",
    prNumber: 1,
    prUrl: "https://github.com/acme/blog/pull/1",
    pushedSha: HEAD,
    finishedAt: new Date(T0.getTime() - 60_000),
  });
  createSqlitePullRequestIntakeStore(db).addItem({
    item: {
      id: "review",
      title: "acme/blog#1 のレビュー",
      kind: "review",
      description: "",
      productId: "p1",
      repository: null,
      source: "github_pull_request",
      status: "todo",
      createdAt: T0,
      updatedAt: T0,
    },
    pullRequest: {
      id: "PR_1",
      repository: "acme/blog",
      repositoryId: "R_1",
      number: 1,
      url: "https://github.com/acme/blog/pull/1",
    },
    triggeredAt: T0,
    headSha: HEAD,
    at: T0,
  });
  return products;
}

// レビューの実行、引き渡し、修正の実行、解消の実行、再レビューを始める段を、同じ DB と同じ偽の GitHub で組む。
// `duringReview` は、レビューのエージェントが報告を書く間に呼ぶ。
function setUp(duringReview: () => void = () => undefined) {
  const products = addItems();
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  const changeRequests = createSqliteChangeRequestRepository(db);
  const intake = createSqlitePullRequestIntakeStore(db);
  const idGenerator = { generate: () => crypto.randomUUID() };
  const github = createFakeReviewGithub({
    repository: "acme/blog",
    number: 1,
    pullRequestId: "PR_1",
    authorId: "U_me",
    labeledAt: LABELED_AT,
    now: () => now,
    head: () => world.pullRequestHead(),
    diff: new Map(),
  });
  const origins = createResolveReviewOrigin({
    repository: items,
    runs,
    pullRequests: intake,
    issues: createSqliteIssueIntakeStore(db, () => {}),
    products,
  });
  const handOffStore = createSqliteReviewHandoffStore(db);
  const reviewHold = createReviewResolutionHold({
    settings: { get: () => SETTINGS },
    workItems: items,
    origins,
    runs,
    handoffs: handOffStore,
    pullRequests: intake,
    clock: { now: () => now },
    onError: (error) => {
      throw error;
    },
  });
  const world = createRunWorld(db, {
    reviewHold,
    now: () => now,
    originHead: HEAD,
    startSha: ORIGIN_START,
    repository: "acme/blog",
    branch: "feature/origin",
    products,
    commits: true,
    replies: (count) =>
      Array.from({ length: count }, (_, index) => ({
        entry: index + 1,
        kind: "fix" as const,
        body: "Fixed.",
      })),
    git: {
      fetchPullRequestHead: async () => ({
        ok: true,
        sha: world.pullRequestHead(),
      }),
      createWorktree: async () => true,
      listPaths: async () => [],
      changedPaths: async () => [],
      mergeForResolution: async () => ({
        kind: "conflicts",
        mergeCommit: "0".repeat(40),
        conflicts: [{ paths: ["src/cache.ts"], kind: "content" }],
      }),
      readIdentity: async () => ({ name: "Me", email: "me@example.com" }),
      conflictMarkerPaths: async () => [],
      sealMerge: async () => RESOLVED,
      readCommitObject: async () =>
        "tree abc\nauthor Me <me@example.com> 0 +0000\ncommitter Me <me@example.com> 0 +0000\n\nMerge",
    },
    deps: {
      products,
      reviews: createSqlitePullRequestReviewStore(db),
      pullRequestIntake: intake,
      reviewPullRequests: github.pullRequests,
      reviewReport: REVIEW_REPORT_FORMAT,
      reviewTriage: REVIEW_TRIAGE_FORMAT,
      // 版を読めないので、読む起動は、読む道具だけで起こす。
      agentVersion: { read: async () => null },
    },
    agent: (request) => {
      if (request.prompt.includes("次に、レビューの報告を")) {
        duringReview();
        return inJson(REPORT);
      }
      if (request.prompt.includes("safeToExecute")) {
        return inJson({ safeToExecute: false, reason: "Not needed." });
      }
      return undefined;
    },
  });
  const handOff = createHandOffReviewFindings({
    settings: { get: () => SETTINGS },
    holds: { record: () => undefined, retain: () => undefined },
    carried: (workItemId, originRunId) =>
      carriedEntries(
        { changeRequests, runs, idGenerator },
        workItemId,
        originRunId,
      ),
    store: handOffStore,
    workItems: items,
    pullRequests: intake,
    origins,
    runs,
    github: github.pullRequests,
    textGate: createReviewTextGate({
      markdown: createPostTextPreparer(),
      local: LOCAL,
      leaks: { scanText: async () => ({ kind: "clean" }) },
    }),
    products,
    clock: { now: () => now },
    ids: idGenerator,
    onMayStart: () => undefined,
    log: () => undefined,
    onError: (error) => {
      throw error;
    },
    countError: (error) => {
      throw error;
    },
  });
  const startRereviews = createStartFixRereviews({
    settings: { get: () => SETTINGS },
    store: createSqliteFixRereviewStore(db),
    waits: createFixRereviewWaits(),
    workItems: items,
    runs,
    products,
    github: github.pullRequests,
    pullRequests: {
      state: async () => ({
        state: "open",
        mergeable: "mergeable",
        baseRefName: "main",
        headSha: world.pullRequestHead(),
        approved: false,
        autoMerge: false,
      }),
    },
    git: {
      treeDiff: async () => [],
      readBlob: async () => ({ kind: "text", text: "" }),
      textDiff: async () => "",
    },
    clock: { now: () => now },
    onMayStart: () => undefined,
    log: () => undefined,
    onError: (error) => {
      throw error;
    },
    countError: (error) => {
      throw error;
    },
  });
  // 着手の確かめを1回流し、始まった実行が終わるのを待つ。
  async function run() {
    now = new Date(now.getTime() + 60_000);
    await world.startNext();
    await world.settled();
    now = new Date(now.getTime() + 60_000);
  }
  // 人が、画面から修正を頼んだことにする。
  function requestFix() {
    queueEntry(
      {
        changeRequests,
        runs,
        idGenerator,
        clock: { now: () => now },
        onMayStart: () => undefined,
      },
      "origin",
      "run-origin",
      {
        id: idGenerator.generate(),
        kind: "screen",
        github: null,
        body: "Read the cache once.",
      },
      { carryOver: false },
    );
  }
  function queueResolution() {
    queueEntry(
      {
        changeRequests,
        runs,
        idGenerator,
        clock: { now: () => now },
        onMayStart: () => undefined,
      },
      "origin",
      "run-origin",
      {
        id: idGenerator.generate(),
        kind: "auto_conflict",
        github: null,
        body: AUTO_CONFLICT_ENTRY_BODY,
      },
      { carryOver: false },
    );
  }
  const conflicts = createPullRequestConflicts();
  const queueAutomatic = createQueueAutoConflictResolution({
    workItems: items,
    runs,
    changeRequests,
    settings: { get: () => ({ ...SETTINGS, autoRun: true }) },
    conflicts,
    reviewHold,
    clock: { now: () => now },
    idGenerator,
    onMayStart: () => undefined,
  });
  // PR の取り込みの回が、衝突を見つけたときと同じことをする。並んでいる依頼の、中身の種別を返す。
  function conflict() {
    const origin = runs
      .listInReview()
      .find((found) => found.id === "run-origin");
    if (origin === undefined) throw new Error("run-origin is not in review");
    conflicts.set(origin.id, true);
    queueAutomatic(origin, {
      baseRefName: "main",
      headSha: world.pullRequestHead(),
      approved: false,
      autoMerge: false,
    });
    return queuedKinds();
  }
  function queuedKinds() {
    return changeRequests
      .findQueued("origin")
      ?.entries.map((entry) => entry.kind);
  }
  return {
    world,
    handOff,
    startRereviews,
    run,
    requestFix,
    queueResolution,
    conflict,
    queuedKinds,
  };
}

// レビュー、引き渡し、修正、衝突の解消、再レビュー、引き渡しの順に進める。
async function throughTheRereview() {
  const chain = setUp();
  await chain.run();
  await chain.handOff();
  await chain.run();
  chain.queueResolution();
  await chain.run();
  await chain.startRereviews();
  await chain.run();
  await chain.handOff();
  return chain;
}

describe("a conflict resolution between the fix and the re-review", () => {
  test("pushes the fix, then the merge commit", async () => {
    const { world } = await throughTheRereview();

    expect(world.pushes).toEqual([
      `acme/blog feature/origin ${PUSHED_COMMIT}`,
      `acme/blog feature/origin ${RESOLVED}`,
    ]);
  });

  test("re-reviews the merge commit in the mode that runs the code", async () => {
    await throughTheRereview();

    expect(
      db.values(
        sql`SELECT trigger, mode, head_sha FROM pull_request_reviews ORDER BY created_at`,
      ),
    ).toEqual([
      ["label", "executing", HEAD],
      ["fix", "executing", RESOLVED],
    ]);
  });

  test("hands the findings of the re-review over to the fix", async () => {
    await throughTheRereview();

    expect(
      db.values(sql`SELECT outcome FROM review_handoffs ORDER BY decided_at`),
    ).toEqual([["handed_off"], ["handed_off"]]);
  });

  test("keeps the head that the label consented to", async () => {
    await throughTheRereview();

    expect(
      db.values(sql`SELECT head_sha_at_label FROM github_pull_requests`),
    ).toEqual([[HEAD]]);
  });
});

describe("a fix and a conflict resolution before the first review", () => {
  // 修正、衝突の解消、最初のレビュー、引き渡しの順に進める。
  async function throughTheFirstReview() {
    const chain = setUp();
    chain.requestFix();
    await chain.run();
    chain.queueResolution();
    await chain.run();
    await chain.run();
    await chain.handOff();
    return chain;
  }

  test("reviews the last push in the mode that runs the code", async () => {
    const { world } = await throughTheFirstReview();

    expect([
      world.pushes,
      db.values(sql`SELECT trigger, mode, head_sha FROM pull_request_reviews`),
      db.values(sql`SELECT head_sha_at_label FROM github_pull_requests`),
    ]).toEqual([
      [
        `acme/blog feature/origin ${PUSHED_COMMIT}`,
        `acme/blog feature/origin ${RESOLVED}`,
      ],
      [["label", "executing", RESOLVED]],
      [[HEAD]],
    ]);
  });

  test("hands the findings of the review over to the fix", async () => {
    const { queuedKinds } = await throughTheFirstReview();

    expect(queuedKinds()).toEqual(["review_finding"]);
  });
});

describe("a conflict that comes while the review runs", () => {
  test("waits for the review, and queues the resolution after the fix of its findings", async () => {
    const seen: unknown[] = [];
    const chain = setUp(() => seen.push(chain.conflict()));
    await chain.run();
    seen.push(chain.conflict());
    await chain.handOff();
    seen.push(chain.conflict());
    await chain.run();
    seen.push(chain.conflict());

    expect(seen).toEqual([
      undefined,
      undefined,
      ["review_finding"],
      ["auto_conflict"],
    ]);
  });

  test("hands the findings over, and the fix pushes before the resolution", async () => {
    const chain = setUp(() => chain.conflict());
    await chain.run();
    chain.conflict();
    await chain.handOff();
    await chain.run();
    chain.conflict();
    await chain.run();

    expect([
      db.values(sql`SELECT outcome FROM review_handoffs`),
      chain.world.pushes,
    ]).toEqual([
      [["handed_off"]],
      [
        `acme/blog feature/origin ${PUSHED_COMMIT}`,
        `acme/blog feature/origin ${RESOLVED}`,
      ],
    ]);
  });

  test("hands the findings over in place of a resolution that was queued before the review ended", async () => {
    const chain = setUp(() => chain.queueResolution());
    await chain.run();
    // 指摘の扱いが決まるまで、並んでいる解消は始まらない。
    await chain.run();
    const before = chain.queuedKinds();
    await chain.handOff();

    expect([before, chain.queuedKinds(), chain.world.pushes]).toEqual([
      ["auto_conflict"],
      ["review_finding"],
      [],
    ]);
  });
});
