import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { carriedEntries } from "@/server/application/carried-entries";
import { createFindingFixHolds } from "@/server/application/finding-fix-holds";
import { createHandOffReviewFindings } from "@/server/application/hand-off-review-findings";
import { createPostGithubReplies } from "@/server/application/post-github-replies";
import { createPostPullRequestReviews } from "@/server/application/post-pull-request-reviews";
import { createResolveReviewOrigin } from "@/server/application/resolve-review-origin";
import { createFakeReviewGithub } from "@/server/application/review-github.test-support";
import { createReviewTextGate } from "@/server/application/review-text-gate";
import {
  createRunWorld,
  PUSHED_COMMIT,
} from "@/server/application/run-world.test-support";
import { createFindUnhandedFindings } from "@/server/application/unhanded-findings";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { localNamesOf } from "@/server/domain/local-names";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteReplyPostStore } from "@/server/infrastructure/db/sqlite-reply-post-store";
import { createSqliteReviewHandoffStore } from "@/server/infrastructure/db/sqlite-review-handoff-store";
import { createSqliteReviewPostStore } from "@/server/infrastructure/db/sqlite-review-post-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { createPostTextPreparer } from "@/server/infrastructure/markdown/post-text-preparer";
import { systemClock } from "@/server/infrastructure/system-clock";

// 連鎖: ファクトリーが作った PR のレビューを投稿する -> 指摘を元のタスクの修正に渡す -> 修正の実行が直して push する
//   -> 指摘ごとの返信を書き、直したものの行のスレッドを解決する。
// 1つの SQLite を、前の段が書いた値のまま次の段に渡す。段の間に、DB への書き込みを挟まない。
// 偽の GitHub は、レビューを書いたときに決めた行のコメントの ID を持ち、返信とスレッドの解決の宛先は、その ID から決まる。
// 外への通信、サーバー、エージェントのプロセスは使わない。
//
// ここで確かめるのは、次のとおりである。
// - 行の指摘への返信がスレッドに書かれて解決され、PR 全体への指摘への返信が、答えの枠の行を持つ会話のコメントに書かれる。本文に引用の行がない
// - 指摘が元のタスクの修正に渡って直されること
// 別のテストが持つもの:
// - 修正の後の再レビューの判断が `head_moved` になることは、start-fix-rereviews.medium.test.ts の "the head is not the commit the fix run pushed" が持つ
// 各段の単独の振る舞いは、post-pull-request-reviews、hand-off-review-findings、post-github-replies の medium が持つ。

const START = new Date("2026-12-11T09:00:00.000Z");
const FINISHED = new Date("2026-12-11T08:00:00.000Z");
const ENABLED = new Date("2026-12-10T00:00:00.000Z");
const HANDED_OFF_AT = new Date("2026-12-11T09:10:00.000Z");
// 指摘を渡してから、ラベルの確かめを信じる長さの中に、修正の実行を始める。
const FIXED_AT = new Date("2026-12-11T09:11:00.000Z");
const REPLIED_AT = new Date("2026-12-11T09:20:00.000Z");
const LABELED_AT = new Date("2026-12-09T09:00:00.000Z");
const HEAD = "a".repeat(40);
const ORIGIN_START = "9".repeat(40);

let db: AppDatabase;
let now: Date;

beforeEach(() => {
  db = openTestDatabase();
  now = START;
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
});

afterEach(() => {
  db.$client.close();
});

// 2つの指摘を持つ報告。1つは差分の行への指摘、1つは PR 全体への指摘(パスも行もない)。
const REPORT: ReviewReport = {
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
    {
      path: null,
      line: null,
      label: "nits",
      depth: null,
      aspect: null,
      title: "No test",
      body: "Nothing covers the change.",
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

// ファクトリーが PR(番号 1)を作った、確認待ちのタスクと、その実行。
function addOrigin() {
  createSqliteWorkItemRepository(db).add({
    id: "origin",
    title: "Origin",
    kind: "feature",
    description: "",
    productId: "p1",
    repository: null,
    source: "ui",
    status: "in_review",
    createdAt: START,
    updatedAt: START,
  });
  const runs = createSqliteRunRepository(db);
  runs.add({
    id: "run-origin",
    workItemId: "origin",
    attempt: 1,
    repository: "acme/blog",
    repositoryId: "R_1",
    branch: "feature/origin",
    startedAt: new Date(FINISHED.getTime() - 3_600_000),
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
    finishedAt: FINISHED,
  });
}

// その PR のレビューのタスク。レビューの実行は、報告を書いて終わっている(ここから先の段が、報告を読む)。
function addReview() {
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
      createdAt: START,
      updatedAt: START,
    },
    pullRequest: {
      id: "PR_1",
      repository: "acme/blog",
      repositoryId: "R_1",
      number: 1,
      url: "https://github.com/acme/blog/pull/1",
    },
    triggeredAt: START,
    headSha: HEAD,
    at: START,
  });
  const runs = createSqliteRunRepository(db);
  runs.add({
    id: "run-review",
    workItemId: "review",
    attempt: 1,
    repository: "acme/blog",
    branch: "chore/afk-2",
    startedAt: new Date(FINISHED.getTime() - 60_000),
    extensionRepository: null,
    extensionSha: null,
  });
  runs.update("run-review", {
    result: "succeeded",
    finishedAt: FINISHED,
    reviewReport: REPORT,
  });
  const reviews = createSqlitePullRequestReviewStore(db);
  reviews.record({
    id: "review-record",
    pullRequestId: "PR_1",
    runId: "run-review",
    headSha: HEAD,
    viewerLogin: "me",
    configSha: "b".repeat(40),
    mode: "executing",
    allowedMode: "executing",
    trigger: "label",
    draftPolicy: "others",
    createdAt: FINISHED,
  });
  reviews.beginReads("run-review");
  reviews.endReads("run-review", {
    reads: 3,
    matched: 3,
    outside: 0,
    unconfirmed: 0,
    unknown: 0,
  });
  db.run(sql`UPDATE work_items SET status = 'reported' WHERE id = 'review'`);
}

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
  pullRequestReviewPosting: true,
  reviewFindingFix: true,
};

// 投稿、引き渡し、着手と修正の実行、返信の投稿を、同じ DB と同じ偽の GitHub で組む。
function setUp() {
  addOrigin();
  addReview();
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  const changeRequests = createSqliteChangeRequestRepository(db);
  const holds = createFindingFixHolds({
    clock: { now: () => now },
    maxAgeMs: 2 * 5 * 60 * 1000,
  });
  const revision = createRunWorld(db, {
    now: () => now,
    originHead: HEAD,
    startSha: ORIGIN_START,
    repository: "acme/blog",
    branch: "feature/origin",
    findingHolds: holds,
    commits: true,
    replies: (count) =>
      Array.from({ length: count }, (_, index) => ({
        entry: index + 1,
        kind: "fix" as const,
        body: `Fixed finding ${index + 1}.`,
      })),
  });
  const github = createFakeReviewGithub({
    repository: "acme/blog",
    number: 1,
    pullRequestId: "PR_1",
    authorId: "U_me",
    labeledAt: LABELED_AT,
    now: () => now,
    head: revision.pullRequestHead,
    diff: new Map([["src/cache.ts", new Set([11, 12, 13])]]),
  });
  const postReviewStore = createSqliteReviewPostStore(db);
  postReviewStore.enabledAt(ENABLED);
  const markdown = createPostTextPreparer();
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  const origins = createResolveReviewOrigin({
    repository: items,
    runs,
    pullRequests: createSqlitePullRequestIntakeStore(db),
    issues: createSqliteIssueIntakeStore(db, () => {}),
    products,
  });
  const handoffs = createSqliteReviewHandoffStore(db);
  const postReviews = createPostPullRequestReviews({
    onFailure: () => {},
    settings: { get: () => SETTINGS },
    store: postReviewStore,
    pullRequests: github.pullRequests,
    reviews: github.reviews,
    leaks: { scanText: async () => ({ kind: "clean" }) },
    workItems: items,
    products,
    local: LOCAL,
    markdown,
    clock: { now: () => now },
    pause: async () => undefined,
    // レビューは、指摘のあるものだけを流す。指摘のないレビューを完了にする段は、この連鎖の外である。
    cleanReviews: { complete: () => undefined },
    unhandedFindings: createFindUnhandedFindings({
      store: handoffs,
      workItems: items,
      pullRequests: createSqlitePullRequestIntakeStore(db),
      origins,
      runs,
      clock: { now: () => now },
    }),
    resolveThreads: async () => "go",
    hideSuperseded: async () => "go",
    idGenerator: { generate: () => crypto.randomUUID() },
    log: () => undefined,
  });
  const handOff = createHandOffReviewFindings({
    settings: { get: () => SETTINGS },
    holds,
    carried: (workItemId, originRunId) =>
      carriedEntries(
        {
          changeRequests,
          runs,
          idGenerator: { generate: () => crypto.randomUUID() },
        },
        workItemId,
        originRunId,
      ),
    store: handoffs,
    workItems: items,
    pullRequests: createSqlitePullRequestIntakeStore(db),
    origins,
    runs,
    github: github.pullRequests,
    textGate: createReviewTextGate({
      markdown,
      local: LOCAL,
      leaks: { scanText: async () => ({ kind: "clean" }) },
    }),
    products,
    clock: { now: () => now },
    ids: { generate: () => crypto.randomUUID() },
    onMayStart: () => undefined,
    log: () => undefined,
    onError: (error) => {
      throw error;
    },
    countError: (error) => {
      throw error;
    },
  });
  const replyStore = createSqliteReplyPostStore(db);
  replyStore.enabledAt(ENABLED);
  const postReplies = createPostGithubReplies({
    onFailure: () => {},
    settings: { get: () => SETTINGS },
    store: replyStore,
    comments: github.comments,
    replies: github.writer,
    leaks: { scanText: async () => ({ kind: "clean" }) },
    runs,
    local: LOCAL,
    markdown,
    clock: { now: () => now },
    pause: async () => undefined,
    idGenerator: { generate: () => crypto.randomUUID() },
    log: () => undefined,
  });
  return {
    items,
    runs,
    changeRequests,
    revision,
    github,
    postReviews,
    handOff,
    handoffs,
    postReplies,
  };
}

// レビューを投稿し、指摘を渡し、修正の実行が終わるまで進める。
async function throughTheFix(world: ReturnType<typeof setUp>) {
  await world.postReviews();
  now = HANDED_OFF_AT;
  await world.handOff();
  now = FIXED_AT;
  await world.revision.startNext();
  await world.revision.settled();
}

describe("the findings of a review, from the post to the replies", () => {
  test("posts the line finding as a comment of the review", async () => {
    const world = setUp();

    await world.postReviews();

    expect(
      world.github.created.map((review) => review.comments.length),
    ).toEqual([1]);
  });

  test("hands both findings over to the item that made the pull request", async () => {
    const world = setUp();
    await world.postReviews();
    now = HANDED_OFF_AT;

    await world.handOff();

    expect(
      world.changeRequests
        .findQueued("origin")
        ?.entries.map((entry) => entry.kind),
    ).toEqual(["review_finding", "review_finding"]);
  });

  test("starts a revision run of the origin item from the handed over request", async () => {
    const world = setUp();
    await world.postReviews();
    now = HANDED_OFF_AT;
    await world.handOff();
    now = FIXED_AT;

    const idle = await world.revision.startNext();
    await world.revision.settled();

    expect([idle, world.runs.findById("run-new-1")?.result]).toEqual([
      { started: "origin" },
      "succeeded",
    ]);
  });

  test("pushes the fix to the pull request", async () => {
    const world = setUp();

    await throughTheFix(world);

    expect(world.revision.pushes).toEqual([
      `acme/blog feature/origin ${PUSHED_COMMIT}`,
    ]);
  });

  test("replies to the line finding in its thread, then resolves the thread", async () => {
    const world = setUp();
    await throughTheFix(world);
    now = REPLIED_AT;

    await world.postReplies();

    expect([
      world.github.threadReplies.map((reply) => reply.threadId),
      world.github.resolved,
    ]).toEqual([["THREAD_PRRC_1"], ["THREAD_PRRC_1"]]);
  });

  test("answers the finding on the whole pull request in the conversation, with no thread to resolve", async () => {
    const world = setUp();
    await throughTheFix(world);
    now = REPLIED_AT;

    await world.postReplies();

    expect(world.github.conversation).toHaveLength(1);
  });

  test("writes every reply in the frame of the factory", async () => {
    const world = setUp();
    await throughTheFix(world);
    now = REPLIED_AT;

    await world.postReplies();

    expect(
      [
        ...world.github.threadReplies.map((reply) => reply.body),
        ...world.github.conversation,
      ].map(
        (body) =>
          body.startsWith("<!-- afktory -->\n") &&
          body.endsWith("\n\n<sub>afktory による自動の返信です</sub>"),
      ),
    ).toEqual([true, true]);
  });

  test("opens the comment in the conversation with the line that names the findings of the review body", async () => {
    const world = setUp();
    await throughTheFix(world);
    now = REPLIED_AT;

    await world.postReplies();

    // `github-reply.ts` の `FINDING_ANSWERS_LINE` と同じ文である。
    expect(world.github.conversation[0]?.split("\n")[1]).toBe(
      "レビューの本文に書いた指摘に回答します。",
    );
  });

  test("writes no line of a reply as a quote", async () => {
    const world = setUp();
    await throughTheFix(world);
    now = REPLIED_AT;

    await world.postReplies();

    expect(
      [
        ...world.github.threadReplies.map((reply) => reply.body),
        ...world.github.conversation,
      ].map((body) => body.split("\n").some((line) => line.startsWith(">"))),
    ).toEqual([false, false]);
  });
});

describe("the note on the findings that are not handed off", () => {
  const NOTE = "自動の修正に渡していません";

  // 指摘を2回渡した後の再レビューにする。
  function afterTwoRounds() {
    for (const [index, trigger] of ["label", "fix"].entries()) {
      const id = `earlier-${index}`;
      db.run(
        sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd, paused_ms) VALUES (${id}, 'review', ${index + 10}, 'acme/blog', 'b', 'reporting', 0, 'succeeded', ${FINISHED.getTime() - 100_000 + index}, 0, 0, 0)`,
      );
      db.run(
        sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at) VALUES (${`rec-${id}`}, ${id}, 'PR_1', ${HEAD}, 'me', ${HEAD}, 'executing', ${trigger}, 'others', 0, ${FINISHED.getTime() - 10_000 + index})`,
      );
      db.run(
        sql`INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES (${id}, 'handed_off', 1, 1)`,
      );
    }
    db.run(sql`UPDATE runs SET attempt = 20 WHERE id = 'run-review'`);
    db.run(
      sql`UPDATE pull_request_reviews SET trigger = 'fix' WHERE id = 'review-record'`,
    );
  }

  // 投稿の本文に断りがあるかと、その後の段が書いた判断。
  async function postThenHandOff(world: ReturnType<typeof setUp>) {
    await world.postReviews();
    now = HANDED_OFF_AT;
    await world.handOff();
    return [
      world.github.created.at(-1)?.body.includes(NOTE),
      world.handoffs.findByRunId("run-review")?.outcome,
    ];
  }

  test("is not written for findings that are handed off after the post", async () => {
    expect(await postThenHandOff(setUp())).toEqual([false, "handed_off"]);
  });

  test("is written for the minor findings that wait for a person", async () => {
    const world = setUp();
    afterTwoRounds();

    expect(await postThenHandOff(world)).toEqual([true, "minor_only"]);
  });

  test("is written when the factory pushed after the reviewed head", async () => {
    const world = setUp();
    db.run(
      sql`UPDATE runs SET pushed_sha = ${"d".repeat(40)} WHERE id = 'run-origin'`,
    );

    expect(await postThenHandOff(world)).toEqual([true, "head_moved"]);
  });
});
