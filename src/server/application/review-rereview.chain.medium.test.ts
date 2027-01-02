import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createHideSupersededReviews } from "@/server/application/hide-superseded-reviews";
import { createPostPullRequestReviews } from "@/server/application/post-pull-request-reviews";
import { createFakeReviewGithub } from "@/server/application/review-github.test-support";
import { createRunWorld } from "@/server/application/run-world.test-support";
import { createStartPullRequestRereviews } from "@/server/application/start-pull-request-rereviews";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { INTAKE_QUIET_PERIOD_MS } from "@/server/domain/github-comment";
import { localNamesOf } from "@/server/domain/local-names";
import { REREVIEW_LIMIT } from "@/server/domain/pull-request-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteReviewPostStore } from "@/server/infrastructure/db/sqlite-review-post-store";
import { createSqliteReviewReplyStore } from "@/server/infrastructure/db/sqlite-review-reply-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteSupersededReviewStore } from "@/server/infrastructure/db/sqlite-superseded-review-store";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { createPostTextPreparer } from "@/server/infrastructure/markdown/post-text-preparer";
import {
  REVIEW_REPORT_FORMAT,
  REVIEW_TRIAGE_FORMAT,
} from "@/server/infrastructure/review-report";
import { systemClock } from "@/server/infrastructure/system-clock";

// 連鎖: レビューの実行が報告を書く -> レビューを GitHub に投稿する -> 書き込める人が指摘に返信する
//   -> 再レビューが始まる -> 新しいレビューの実行が報告を書き -> それを投稿する。
// 1つの SQLite を、前の段が書いた値のまま次の段に渡す。段の間に、DB への書き込みを挟まない。
// 偽の GitHub は、レビューを書いたときに決めた行のコメントの ID を持ち、返信の読み出しは、その ID の下に返信を置く。
// 外への通信、サーバー、エージェントのプロセスは使わない。エージェントの報告は、本物の形(`REVIEW_REPORT_FORMAT`)で返す。
//
// ここで確かめるのは、次のとおりである。
// - 返信ごとに再レビューが始まり、新しい実行の結果が投稿され、自動の再レビューが上限(3回)で止まること
// 別のテストが持つもの:
// - ラベルの付け直しが再レビューを始めることは、add-github-pull-requests.medium.test.ts の "starts a re-review after the review that was running reports" が持つ
// 各段の単独の振る舞いは、run-work-item-review、post-pull-request-reviews、start-pull-request-rereviews の small / medium が持つ。

const T0 = new Date("2026-12-11T08:00:00.000Z");
const ENABLED = new Date("2026-12-10T00:00:00.000Z");
const LABELED_AT = new Date("2026-12-09T09:00:00.000Z");
const HEAD = "a".repeat(40);
const MOVED = "c".repeat(40);
const CONFIG = "b".repeat(40);

let db: AppDatabase;
let now: Date;
// PR の今の先頭。レビューの実行が終わった後に、動かして使う。
let head: string;

beforeEach(() => {
  db = openTestDatabase();
  now = T0;
  head = HEAD;
});

afterEach(() => {
  db.$client.close();
});

function minutesLater(minutes: number): Date {
  return new Date(now.getTime() + minutes * 60_000);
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

// レビューは、下書きにせず、すぐ送る(`reviewDraft: "none"`)。下書きは、人が GitHub で送るまで、次の段へ進まない。
const SETTINGS = {
  ...DEFAULT_FACTORY_SETTINGS,
  pullRequestReview: true,
  pullRequestReviewPosting: true,
  reviewDraft: "none",
} as const;

// 読むだけの起動が返す、読んだ場所の確かめ。作業のフォルダの外を読んでいない。
const READ_AUDIT = {
  reads: 3,
  matched: 3,
  outside: 0,
  unconfirmed: 0,
  unknown: 0,
};

// 回ごとに違う、1つの指摘を持つ報告。エージェントは、本物の形で返す。
function reportOf(cycle: number) {
  return {
    summary: `Review number ${cycle}.`,
    findings: [
      {
        path: "src/cache.ts",
        line: 12,
        label: "imo",
        depth: null,
        title: `Reads twice (${cycle})`,
        body: "The second read can be stale.",
      },
    ],
    unverified: [],
  };
}

// 他人の PR(番号 1)に、ラベルが付いて、足したばかりのレビューのタスク。実行は、まだない。
function addReviewItem() {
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

// 着手、レビューの実行、投稿、返信の読み出しを、同じ DB と同じ偽の GitHub で組む。
function setUp() {
  const products = addReviewItem();
  const github = createFakeReviewGithub({
    repository: "acme/blog",
    number: 1,
    pullRequestId: "PR_1",
    authorId: "U_author",
    labeledAt: LABELED_AT,
    now: () => now,
    head: () => head,
    diff: new Map([["src/cache.ts", new Set([11, 12, 13])]]),
  });
  let cycles = 0;
  // 作業のフォルダの外を読む実行の番号(何回目のレビューか)と、エージェントに渡した頼み。
  const outside = new Set<number>();
  const prompts: string[] = [];
  const world = createRunWorld(db, {
    now: () => now,
    originHead: HEAD,
    startSha: CONFIG,
    repository: "acme/blog",
    branch: "chore/afk",
    products,
    settings: { reviewDraft: "none" },
    git: {
      fetchPullRequestHead: async () => ({ ok: true, sha: HEAD }),
      createWorktree: async () => true,
      listPaths: async () => [],
    },
    deps: {
      products,
      reviews: createSqlitePullRequestReviewStore(db),
      pullRequestIntake: createSqlitePullRequestIntakeStore(db),
      reviewPullRequests: github.pullRequests,
      reviewReport: REVIEW_REPORT_FORMAT,
      reviewTriage: REVIEW_TRIAGE_FORMAT,
    },
    agent: (request) => {
      prompts.push(request.prompt);
      // 報告の起動は、読む起動と同じ道具で、呼び出しを断り、文で答えさせる。動かしてよいかの判断も同じ形なので、頼む文で見分ける。
      if (
        request.denyToolCalls === true &&
        request.prompt.includes("次に、レビューの報告を")
      ) {
        cycles += 1;
        return {
          resultText: `\`\`\`json\n${JSON.stringify(reportOf(cycles))}\n\`\`\``,
        };
      }
      if (!request.readOnly) return undefined;
      return {
        readAudit: outside.has(cycles + 1)
          ? { ...READ_AUDIT, outside: 1 }
          : READ_AUDIT,
      };
    },
  });
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  const postStore = createSqliteReviewPostStore(db);
  postStore.enabledAt(ENABLED);
  const postReviews = createPostPullRequestReviews({
    onFailure: () => {},
    settings: { get: () => SETTINGS },
    store: postStore,
    pullRequests: github.pullRequests,
    reviews: github.reviews,
    leaks: { scanText: async () => ({ kind: "clean" }) },
    workItems: items,
    products,
    local: LOCAL,
    markdown: createPostTextPreparer(),
    clock: { now: () => now },
    pause: async () => undefined,
    cleanReviews: { complete: () => undefined },
    unhandedFindings: () => null,
    resolveThreads: async () => "go",
    hideSuperseded: createHideSupersededReviews({
      settings: { get: () => SETTINGS },
      store: createSqliteSupersededReviewStore(db),
      replies: github.writer,
      clock: { now: () => now },
      pause: async () => undefined,
      log: () => undefined,
    }),
    idGenerator: { generate: () => crypto.randomUUID() },
    log: () => undefined,
  });
  let replyId = 0;
  const startRereviews = createStartPullRequestRereviews({
    settings: { get: () => SETTINGS },
    store: createSqliteReviewReplyStore(db),
    reviewPosts: postStore,
    github: github.replyScan,
    comments: github.comments,
    reactions: github.reactions,
    pause: async () => undefined,
    clock: { now: () => now },
    onMayStart: () => undefined,
    log: () => undefined,
    onError: (error) => {
      throw error;
    },
  });
  // 書き込める人が、いちばん新しいレビューの指摘に返信し、静かな時間が過ぎた後に、再レビューの回を流す。
  async function reply() {
    const latest = github.posted.at(-1);
    if (latest === undefined) throw new Error("no review comment to reply to");
    replyId += 1;
    // 返信は、行のコメントより後に書かれる。
    now = minutesLater(1);
    github.addHumanReply({
      id: `REPLY_${replyId}`,
      rootId: latest.nodeId,
      author: { id: "U_maintainer", login: "maintainer" },
      body: "This does not apply. Please check again.",
      createdAt: now,
    });
    now = new Date(now.getTime() + INTAKE_QUIET_PERIOD_MS + 1000);
    await startRereviews();
  }
  // 利用者がラベルを付け直し、同じタスクの再レビューを始める。
  function relabel() {
    now = minutesLater(1);
    createSqlitePullRequestIntakeStore(db).relabel("PR_1", {
      triggeredAt: now,
      headSha: HEAD,
      at: now,
      replacement: null,
    });
  }
  // 着手の確かめを1回流し、実行が終わるのを待つ。
  async function run() {
    await world.startNext();
    await world.settled();
  }
  return {
    world,
    github,
    items,
    runs,
    postReviews,
    reply,
    relabel,
    run,
    outside,
    prompts,
  };
}

function triggers(): unknown[][] {
  return db.values(
    sql`SELECT trigger FROM pull_request_reviews ORDER BY created_at, id`,
  );
}

describe("a review of a pull request, from the first report to the re-review", () => {
  test("writes the first review from the report of the run", async () => {
    const world = setUp();
    await world.run();
    now = minutesLater(10);

    await world.postReviews();

    expect(
      world.github.created.map((review) => review.comments.length),
    ).toEqual([1]);
  });

  test("starts a re-review of the item when a person replies to the finding", async () => {
    const world = setUp();
    await world.run();
    now = minutesLater(10);
    await world.postReviews();

    await world.reply();

    expect(world.items.findById("review")?.status).toBe("todo");
  });

  test("starts a re-review when a person replies to the finding of a review that was written after the head had moved", async () => {
    const world = setUp();
    await world.run();
    head = MOVED;
    now = minutesLater(10);
    await world.postReviews();

    await world.reply();

    expect(world.items.findById("review")?.status).toBe("todo");
  });

  test("runs the re-review as a new run that the reply caused", async () => {
    const world = setUp();
    await world.run();
    now = minutesLater(10);
    await world.postReviews();
    await world.reply();

    await world.run();

    expect(triggers()).toEqual([["label"], ["reply"]]);
  });

  test("writes the new review as a second review of the same pull request", async () => {
    const world = setUp();
    await world.run();
    now = minutesLater(10);
    await world.postReviews();
    await world.reply();
    await world.run();
    now = minutesLater(10);

    await world.postReviews();

    expect(
      world.github.created.map((review) =>
        review.body.includes("Review number 2"),
      ),
    ).toEqual([false, true]);
  });

  test("hides the first review in the round after the second was written, once", async () => {
    const world = setUp();
    await world.run();
    now = minutesLater(10);
    await world.postReviews();
    await world.reply();
    await world.run();
    now = minutesLater(10);
    await world.postReviews();

    await world.postReviews();
    await world.postReviews();

    expect(world.github.hiddenReviews).toEqual(["PRR_1"]);
  });

  test("starts no more re-reviews after the limit of automatic re-reviews in a row", async () => {
    const world = setUp();
    await world.run();
    for (let cycle = 1; cycle <= REREVIEW_LIMIT; cycle += 1) {
      now = minutesLater(10);
      await world.postReviews();
      await world.reply();
      await world.run();
    }
    now = minutesLater(10);
    await world.postReviews();

    await world.reply();

    // 書いたレビューの数も数える。最後の投稿が失敗したときも、再レビューは始まらないので、上限で止まったことと見分ける。
    expect([
      world.items.findById("review")?.status,
      triggers().length,
      world.github.created.length,
    ]).toEqual(["reported", REREVIEW_LIMIT + 1, REREVIEW_LIMIT + 1]);
  });
});

describe("a re-review after a re-review that read outside the work folder", () => {
  // 1回目は投稿し、返信で始めた2回目は外を読んで投稿を止め、ラベルの付け直しで3回目を走らせる。3回目の再レビューの頼みを返す。
  async function thirdPrompt() {
    const world = setUp();
    world.outside.add(2);
    await world.run();
    now = minutesLater(10);
    await world.postReviews();
    await world.reply();
    await world.run();
    now = minutesLater(10);
    await world.postReviews();
    world.relabel();
    world.prompts.length = 0;
    await world.run();
    return world.prompts.filter((prompt) =>
      prompt.includes("これは再レビューです"),
    );
  }

  test("does not hand the report of the held review to the agent", async () => {
    const prompts = await thirdPrompt();

    expect(prompts.join("")).not.toContain("Review number 2");
  });

  test("hands the report of the posted review before it instead", async () => {
    const prompts = await thirdPrompt();

    expect(prompts.join("")).toContain("Review number 1");
  });
});
