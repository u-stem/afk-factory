import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createCleanReviewCompletion } from "@/server/application/complete-clean-review";
import { READ_RETRY_BASE_MS } from "@/server/application/github-write-round";
import { withoutFrame } from "@/server/application/loggable-error.test-support";
import type { ReadAudit } from "@/server/application/ports/agent-runner";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { PullRequestSnapshot } from "@/server/application/ports/github-review-pull-requests";
import type {
  CreatedReview,
  GithubReviews,
  ReviewDiff,
  ViewerReviews,
  WriteResult,
} from "@/server/application/ports/github-reviews";
import type { LeakScanResult } from "@/server/application/ports/leak-scanner";
import { createPostGithubReplies } from "@/server/application/post-github-replies";
import { createPostPullRequestReviews } from "@/server/application/post-pull-request-reviews";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/rate-limit-backoff";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
  type ReviewDraft,
} from "@/server/domain/factory-settings";
import type { LocalNames } from "@/server/domain/local-names";
import {
  POST_RETRY_DELAY_MS,
  POST_WINDOW_MS,
  STALE_POSTING_MS,
} from "@/server/domain/post-attempt";
import type {
  ReviewFinding,
  ReviewMode,
  ReviewReport,
} from "@/server/domain/pull-request-review";
import {
  composeFindingComment,
  parseFindingMarker,
  type ReadBackComment,
  REVIEW_DRAFT_WATCH_MS,
  reviewMarker,
  type ReviewPostReason,
  type UnhandedFindings,
} from "@/server/domain/review-post";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  FINISHED_AT as FIX_FINISHED_AT,
  PUSHED_SHA as FIX_PUSHED_SHA,
  seedReplyRequest,
} from "@/server/infrastructure/db/reply-request.test-support";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteReplyPostStore } from "@/server/infrastructure/db/sqlite-reply-post-store";
import { createSqliteReviewPostStore } from "@/server/infrastructure/db/sqlite-review-post-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { createPostTextPreparer } from "@/server/infrastructure/markdown/post-text-preparer";
import { systemClock } from "@/server/infrastructure/system-clock";

const START = new Date("2026-12-11T09:00:00.000Z");
const FINISHED = new Date("2026-12-11T08:00:00.000Z");
const ENABLED = new Date("2026-12-10T00:00:00.000Z");
const LATER_TIME = new Date("2026-12-11T10:00:00.000Z");
const HEAD = "a".repeat(40);
const MOVED = "c".repeat(40);
const REVIEW_URL = "https://github.com/acme/blog/pull/1#pullrequestreview-77";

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
});

afterEach(() => {
  db.$client.close();
});

const FINDING: ReviewFinding = {
  path: "src/cache.ts",
  line: 12,
  label: "imo",
  depth: null,
  aspect: null,
  title: "Reads twice",
  body: "The second read can be stale.",
  checked: [],
};

// 行のコメントを読み戻した結果。パスと印は、`FINDING` を、位置 `index` の行のコメントにしたものと同じ。
function commentAt(nodeId: string, index = 0): ReadBackComment {
  return {
    nodeId,
    path: FINDING.path ?? "",
    body: composeFindingComment({
      label: FINDING.label,
      depth: null,

      title: FINDING.title,
      body: FINDING.body,
      checked: [],
      postId: "id-1",
      index,
    }),
  };
}

function report(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "The change reads the cache twice.",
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
    ...overrides,
  };
}

// タスク `item-<n>`(PR_<n>、番号 <n>)に、成功で終わった実行と、そのレビューの記録を足す。タスクは確認待ち。
function addReview(
  suffix = "1",
  options: {
    readonly report?: ReviewReport;
    readonly mode?: ReviewMode;
    readonly reads?: ReadAudit;
    readonly finishedAt?: Date;
    readonly draftPolicy?: ReviewDraft;
    readonly startedAt?: Date;
    /** あとからの投稿を頼んだ時刻。 */
    readonly requestedAt?: Date;
  } = {},
) {
  const itemId = `item-${suffix}`;
  const runId = `run-${suffix}`;
  createSqlitePullRequestIntakeStore(db).addItem({
    item: {
      id: itemId,
      title: `acme/blog#${suffix} のレビュー`,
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
      id: `PR_${suffix}`,
      repository: "acme/blog",
      repositoryId: "R_1",
      number: Number(suffix),
      url: `https://github.com/acme/blog/pull/${suffix}`,
    },
    triggeredAt: START,
    headSha: HEAD,
    at: START,
  });
  const runs = createSqliteRunRepository(db);
  runs.add({
    id: runId,
    workItemId: itemId,
    attempt: 1,
    repository: "acme/blog",
    branch: `chore/afk-${suffix}`,
    startedAt: options.startedAt ?? new Date(FINISHED.getTime() - 60_000),
    extensionRepository: null,
    extensionSha: null,
  });
  runs.update(runId, {
    result: "succeeded",
    finishedAt: options.finishedAt ?? FINISHED,
    reviewReport: options.report ?? report(),
  });
  const reviews = createSqlitePullRequestReviewStore(db);
  reviews.record({
    id: `review-${suffix}`,
    pullRequestId: `PR_${suffix}`,
    runId,
    headSha: HEAD,
    viewerLogin: "me",
    configSha: "b".repeat(40),
    mode: options.mode ?? "read_only",
    allowedMode: options.mode ?? "read_only",
    trigger: "label",
    draftPolicy: options.draftPolicy ?? "others",
    createdAt: FINISHED,
  });
  if (options.reads !== undefined) {
    reviews.beginReads(runId);
    reviews.endReads(runId, options.reads);
  } else {
    reviews.beginReads(runId);
    reviews.endReads(runId, {
      reads: 3,
      matched: 3,
      outside: 0,
      unconfirmed: 0,
      unknown: 0,
    });
  }
  db.run(sql`UPDATE work_items SET status = 'reported' WHERE id = ${itemId}`);
  if (options.requestedAt !== undefined) {
    db.run(
      sql`UPDATE pull_request_reviews SET post_requested_at = ${options.requestedAt.getTime()} WHERE id = ${`review-${suffix}`}`,
    );
  }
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
    headSha: HEAD,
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

type CreateInput = Parameters<GithubReviews["createReview"]>[0];
type StatusInput = Parameters<GithubReviews["setStatus"]>[0];

// テストが書き換える、ports の答えと、ports が受けた呼び出しの記録。
type World = {
  now: Date;
  settings: FactorySettings;
  snapshot: () => GithubAnswer<PullRequestSnapshot | null>;
  snapshotReads: number;
  diff: () => GithubAnswer<ReviewDiff | null>;
  /** レビューした版の差分。先頭が動いたときに読む。 */
  diffAt: () => GithubAnswer<ReviewDiff | null>;
  /** `readDiffAt` に渡された、取り込み先の名前と、コミット。 */
  diffAtGiven: { readonly base: string; readonly sha: string }[];
  viewerReviews: (pullRequestId: string) => GithubAnswer<ViewerReviews | null>;
  viewerLogin: () => GithubAnswer<string>;
  /** `readViewerLogin` を呼んだ数。 */
  loginReads: number;
  /** `readViewerReviews` に渡された、ログイン名。 */
  loginsGiven: string[];
  /** 呼ばれた順に使う、`createReview` の答え。尽きたら、成功を返す。 */
  creates: ((input: CreateInput) => WriteResult<CreatedReview>)[];
  created: CreateInput[];
  status: () => WriteResult<null>;
  statuses: StatusInput[];
  readBack: () => GithubAnswer<readonly ReadBackComment[] | null>;
  leak: LeakScanResult<never>;
  scanned: string[];
  throwOnCreate: boolean;
  ids: number;
  /** 完了にする関数に渡された、タスクの ID。 */
  completions: string[];
  /** 渡されたタスクの ID を、記録のほかに受ける関数。本物の完了を、つなぐときに使う。 */
  alsoComplete: ((workItemId: string) => void) | undefined;
  /** 元のタスクの修正に渡さずに残る指摘の答え。 */
  unhanded: () => UnhandedFindings | null;
  /** 前のレビューを隠す段が、呼ばれたときに受けた値と、そのときのタスク 1 の投稿の状態と、スレッドを解決する段が呼ばれた数。 */
  hideCalls: {
    readonly writes: number;
    readonly state: string | undefined;
    readonly resolved: number;
  }[];
  hideNext: "go" | "backoff" | "full";
  hideThrows: boolean;
  /** 前の指摘のスレッドを解決する段が、呼ばれたときに受けた、回の値と、そのときのタスク 1 の投稿の状態。 */
  resolveCalls: {
    readonly writes: number;
    readonly onlyRequested: boolean;
    readonly state: string | undefined;
  }[];
  /** その段が返す続け方。 */
  resolveNext: "go" | "backoff" | "full";
  /** その段が、回の値の書き込みの数に足す数。 */
  resolveWrites: number;
  resolveThrows: boolean;
};

// ports を作り、1回分の投稿を流す世界。テストは、`world` の値を書き換えて、場面を作る。
// この Mac のフォルダと、書き換える先の名前。
const LOCAL: LocalNames = {
  folders: [
    {
      path: "/Users/tester/.local/share/afk",
      placeholder: "AFKTORY_DATA",
    },
    { path: "/Users/tester", placeholder: "~" },
  ],
  people: [],
  userName: "tester",
};

function setUp(local: LocalNames = LOCAL) {
  const store = createSqliteReviewPostStore(db);
  store.enabledAt(ENABLED);
  const logs: string[] = [];
  const pauses: number[] = [];
  const world: World = {
    now: START,
    settings: {
      ...DEFAULT_FACTORY_SETTINGS,
      pullRequestReview: true,
      pullRequestReviewPosting: true,
    },
    snapshot: () => ({ ok: true, value: snapshot() }),
    snapshotReads: 0,
    diff: () => ({
      ok: true,
      value: new Map([["src/cache.ts", new Set([11, 12, 13])]]),
    }),
    diffAt: () => ({
      ok: true,
      value: new Map([["src/cache.ts", new Set([11, 12, 13])]]),
    }),
    diffAtGiven: [],
    viewerReviews: () => ({
      ok: true,
      value: { reviews: [], complete: true },
    }),
    viewerLogin: () => ({ ok: true, value: "me" }),
    loginReads: 0,
    loginsGiven: [],
    creates: [],
    created: [],
    status: () => ({ ok: true, value: null }),
    statuses: [],
    readBack: () => ({ ok: true, value: [commentAt("PRRC_1")] }),
    leak: { kind: "clean" },
    scanned: [],
    throwOnCreate: false,
    ids: 0,
    completions: [],
    alsoComplete: undefined,
    unhanded: () => null,
    resolveCalls: [],
    hideCalls: [],
    hideNext: "go",
    hideThrows: false,
    resolveNext: "go",
    resolveWrites: 0,
    resolveThrows: false,
  };
  const reviews: GithubReviews = {
    readViewerLogin: async () => {
      world.loginReads += 1;
      return world.viewerLogin();
    },
    readViewerReviews: async (id, login) => {
      world.loginsGiven.push(login);
      return world.viewerReviews(id);
    },
    readDiff: async () => world.diff(),
    readDiffAt: async (_repository, base, sha) => {
      world.diffAtGiven.push({ base, sha });
      return world.diffAt();
    },
    createReview: async (input) => {
      world.created.push(input);
      if (world.throwOnCreate) throw new Error("boom with a body");
      const next = world.creates.shift();
      if (next !== undefined) return next(input);
      return {
        ok: true,
        value: {
          databaseId: 77,
          nodeId: "PRR_77",
          url: REVIEW_URL,
          state: input.draft ? "PENDING" : "COMMENTED",
        },
      };
    },
    readReviewComments: async () => world.readBack(),
    setStatus: async (input) => {
      world.statuses.push(input);
      return world.status();
    },
  };
  const run = createPostPullRequestReviews({
    onFailure: () => {},
    settings: { get: () => world.settings },
    store,
    pullRequests: {
      readPullRequest: async () => {
        world.snapshotReads += 1;
        return world.snapshot();
      },
    },
    reviews,
    leaks: {
      scanText: async (input) => {
        world.scanned.push(`${input.title}\n${input.body}`);
        return world.leak;
      },
    },
    workItems: createSqliteWorkItemRepository(db),
    products: createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }),
    local,
    markdown: createPostTextPreparer(),
    clock: { now: () => world.now },
    pause: async (ms) => {
      pauses.push(ms);
    },
    cleanReviews: {
      complete: (workItemId) => {
        world.completions.push(workItemId);
        world.alsoComplete?.(workItemId);
      },
    },
    unhandedFindings: () => world.unhanded(),
    hideSuperseded: async (round) => {
      world.hideCalls.push({
        writes: round.writes,
        state: storedState(),
        resolved: world.resolveCalls.length,
      });
      if (world.hideThrows) throw new Error("boom with a body");
      return world.hideNext;
    },
    resolveThreads: async (round) => {
      world.resolveCalls.push({
        writes: round.writes,
        onlyRequested: round.onlyRequested,
        state: storedState(),
      });
      round.writes += world.resolveWrites;
      if (world.resolveThrows) throw new Error("boom with a body");
      return world.resolveNext;
    },
    idGenerator: { generate: () => `id-${(world.ids += 1)}` },
    log: (message) => logs.push(withoutFrame(message)),
  });
  return { world, store, run, logs, pauses };
}

// 既定の成功と同じ答え。続く呼び出しに、先に成功を返したいときに、`world.creates` へ積む。
function createdReview(input: CreateInput): WriteResult<CreatedReview> {
  return {
    ok: true,
    value: {
      databaseId: 77,
      nodeId: "PRR_77",
      url: REVIEW_URL,
      state: input.draft ? "PENDING" : "COMMENTED",
    },
  };
}

function post(itemId = "item-1") {
  const views = createSqliteReviewPostStore(db).listByWorkItem(itemId);
  return [...views.values()][0]?.post ?? null;
}

// 投稿の記録の、渡した行のコメントの控え。
function inlineFindingsOf(): unknown {
  return db.values(
    sql`SELECT inline_findings FROM pull_request_review_posts`,
  )[0]?.[0];
}

function state(itemId = "item-1"): string | undefined {
  return post(itemId)?.state;
}

// 段の見本が控える、レビュー 1 の投稿の状態。行が正しくない場面でも投げないように、列だけを読む。
function storedState(): string | undefined {
  const value = db.values(
    sql`SELECT state FROM pull_request_review_posts WHERE review_id = 'review-1'`,
  )[0]?.[0];
  return typeof value === "string" ? value : undefined;
}

describe("the findings that are not handed off", () => {
  test("tells the count and the reason in the body", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.unhanded = () => ({ count: 1, reason: "minor_only" });

    await run();

    expect(world.created[0]?.body).toContain(
      "指摘1件は、自動の修正に渡していません。理由: 再レビューに must の指摘がなかった。",
    );
  });

  test("tells them again in the body that is written without line comments", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.unhanded = () => ({ count: 1, reason: "minor_only" });
    world.creates = [() => ({ ok: false, outcome: "unresolvable" })];

    await run();

    expect(world.created[1]?.body).toContain(
      "指摘1件は、自動の修正に渡していません。",
    );
  });

  test("posts without the note when the records cannot be read", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run, logs } = setUp();
    world.unhanded = () => {
      throw new Error("boom with a body");
    };

    await run();

    expect([
      state(),
      world.created[0]?.body.includes("渡していません"),
      logs.some((line) => line.includes("posting without the note")),
      logs.some((line) => line.includes("boom")),
    ]).toEqual(["posted", false, true, false]);
  });
});

describe("the switches", () => {
  test("does nothing and forgets the time of enabling while the review is off", async () => {
    addReview();
    const { world, run, store } = setUp();
    world.settings = { ...world.settings, pullRequestReview: false };

    await run();

    expect([
      world.created.length,
      world.snapshotReads,
      store.enabledAt(START),
    ]).toEqual([0, 0, START]);
  });

  test("does not post the result of a run that started before the posting was switched on, even if it finished after", async () => {
    addReview("1", { startedAt: new Date(ENABLED.getTime() - 1000) });
    const { world, run } = setUp();

    await run();

    expect([world.created.length, post()?.reason]).toEqual([
      0,
      "before_enabled",
    ]);
  });

  test("does nothing while the posting is off", async () => {
    addReview();
    const { world, run } = setUp();
    world.settings = { ...world.settings, pullRequestReviewPosting: false };

    await run();

    expect([world.created.length, state()]).toEqual([0, undefined]);
  });

  test("does not post a review that finished before the posting was switched on", async () => {
    addReview();
    const { world, run, store } = setUp();
    store.disable();
    world.settings = { ...world.settings, pullRequestReviewPosting: false };
    await run();
    world.settings = { ...world.settings, pullRequestReviewPosting: true };

    await run();

    expect([world.created.length, post()?.reason]).toEqual([
      0,
      "before_enabled",
    ]);
  });

  test("stops before it writes when the posting is switched off while it reads", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.diff = () => {
      world.settings = { ...world.settings, pullRequestReviewPosting: false };
      return { ok: true, value: new Map() };
    };

    await run();

    expect([world.created.length, state()]).toEqual([0, undefined]);
  });
});

describe("a review without findings", () => {
  test("posts one review that is a comment, on the reviewed commit, with the markers", async () => {
    addReview();
    const { world, run } = setUp();

    await run();

    expect(world.created).toHaveLength(1);
    const [input] = world.created;
    expect(input).toMatchObject({
      repository: "acme/blog",
      number: 1,
      commitId: HEAD,
      draft: false,
      comments: [],
    });
    expect(input?.body.startsWith("<!-- afktory -->\n")).toBe(true);
    expect(
      input?.body.endsWith(
        `\n\n<sub>afktory による自動レビュー ・ 対象 ${HEAD}</sub>`,
      ),
    ).toBe(true);
    expect(input?.body).toContain(reviewMarker("id-1"));
    expect(input?.body).toContain("## ✅ 指摘はありません");
    expect(input?.body).toContain("コードは動かさず読んだだけです。");
  });

  test("lists in the body the changed files whose diff the review did not read", async () => {
    addReview("1");
    addReview("2");
    const reviews = createSqlitePullRequestReviewStore(db);
    reviews.recordChanges("run-1", {
      base: "f".repeat(40),
      files: ["src/a.ts", "src/b.ts"],
    });
    reviews.markDiffRead("run-1", ["src/b.ts"]);
    const { world, run } = setUp();

    await run();

    const bodyOf = (number: number) =>
      world.created.find((input) => input.number === number)?.body ?? "";
    expect([
      bodyOf(1).includes("> [!WARNING]"),
      bodyOf(1).includes("`src/a.ts`"),
      bodyOf(1).includes("`src/b.ts`"),
      bodyOf(2).includes("> [!WARNING]"),
    ]).toEqual([true, true, false, false]);
  });

  test("says in the body that a read-only pull request is not run by rule", async () => {
    addReview();
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain(
      "コードを動かす条件を満たしていません",
    );
  });

  test("does not say that a pull request is read only when the review ran the code", async () => {
    addReview("1", {
      mode: "executing",
      report: report({ mode: "executing", executed: true }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).not.toContain(
      "コードを動かす条件を満たしていません",
    );
  });

  describe("after a previous review", () => {
    const FIXED = {
      reviewId: "review-1",
      verdicts: [{ index: 0, verdict: "fixed" as const }],
    };
    const bodyAfter = async (
      previousFindings: ReviewReport["findings"],
      overrides: Partial<ReviewReport>,
    ) => {
      addReview("1", { report: report({ findings: previousFindings }) });
      addReview("2", { report: report({ previous: FIXED, ...overrides }) });
      const { world, run } = setUp();
      await run();
      return world.created.find(({ number }) => number === 2)?.body;
    };

    test("tells the results of the previous findings", async () => {
      expect(await bodyAfter([FINDING], {})).toContain(
        "前の指摘1件は、直りました。",
      );
    });

    test("does not tell them when the review stopped", async () => {
      expect(
        await bodyAfter([FINDING], { outcome: "stopped", stopReason: "R" }),
      ).not.toContain("前の指摘");
    });

    test("does not tell them when the previous review had no finding", async () => {
      expect(await bodyAfter([], {})).not.toContain("前の指摘");
    });

    test("does not tell them when the previous review is gone", async () => {
      expect(
        await bodyAfter([FINDING], {
          previous: { ...FIXED, reviewId: "none" },
        }),
      ).not.toContain("前の指摘");
    });
  });

  test("records that the review was posted, with the url", async () => {
    addReview();
    const { run } = setUp();

    await run();

    expect(post()).toMatchObject({
      state: "posted",
      reason: null,
      attempts: 1,
      url: REVIEW_URL,
      draft: false,
    });
  });

  test("sets the success status on the reviewed commit", async () => {
    addReview();
    const { world, run } = setUp();

    await run();

    expect(world.statuses).toEqual([
      {
        repository: "acme/blog",
        sha: HEAD,
        context: "afktory/review",
        state: "success",
        description: "指摘はありません (aaaaaaa)",
      },
    ]);
  });

  test.each([
    ["fixed", 1],
    ["not_fixed", 0],
  ] as const)(
    "sets the success status of a re-review whose previous finding is %s on %d commits",
    async (verdict, count) => {
      addReview("1", { report: report({ findings: [FINDING] }) });
      addReview("2", {
        report: report({
          previous: { reviewId: "review-1", verdicts: [{ index: 0, verdict }] },
        }),
      });
      const { world, run } = setUp();

      await run();

      expect(world.statuses).toHaveLength(count);
    },
  );

  // 見出しが、読まなかったファイルを、見てほしい点に数えるため。
  test.each<[string, readonly string[], number]>([
    ["every changed file", ["src/a.ts", "src/b.ts"], 1],
    ["only a part of the changed files", ["src/b.ts"], 0],
  ])(
    "sets the success status only for a review that read every changed file (%s)",
    async (_case, read, count) => {
      addReview();
      const reviews = createSqlitePullRequestReviewStore(db);
      reviews.recordChanges("run-1", {
        base: "f".repeat(40),
        files: ["src/a.ts", "src/b.ts"],
      });
      reviews.markDiffRead("run-1", read);
      const { world, run } = setUp();

      await run();

      expect(world.statuses).toHaveLength(count);
    },
  );

  test("records the success of the status", async () => {
    addReview();
    const { run } = setUp();

    await run();

    expect(post()?.status).toBe("success");
  });

  test("records a status that failed and still counts the review as posted", async () => {
    addReview();
    const { world, run, logs } = setUp();
    world.status = () => ({ ok: false, outcome: "rejected" });

    await run();

    expect([post()?.state, post()?.status, logs.at(-1)]).toEqual([
      "posted",
      "failed",
      "Could not set the status of the review of acme/blog (rejected)",
    ]);
  });

  test("ends the round when the status hits a rate limit", async () => {
    addReview("1");
    addReview("2");
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot() });
    world.status = () => ({ ok: false, outcome: "rate_limited" });

    await run();

    expect(world.created).toHaveLength(1);
  });

  test("does not say that there is no finding for a report that is not structured", async () => {
    addReview("1", { report: report({ unstructured: true }) });
    const { world, run } = setUp();

    await run();

    expect([
      world.created[0]?.body.includes("指摘はありません"),
      world.statuses,
    ]).toEqual([false, []]);
  });

  test("does not set the status for a report that was cut", async () => {
    addReview("1", { report: report({ truncated: true }) });
    const { world, run } = setUp();

    await run();

    expect(world.statuses).toEqual([]);
  });
});

describe("a review with findings", () => {
  const withFinding = () =>
    addReview("1", { report: report({ findings: [FINDING] }) });

  test("puts a finding on a line of the diff into an inline comment", async () => {
    withFinding();
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.comments).toEqual([
      {
        path: "src/cache.ts",
        line: 12,
        body: expect.stringMatching(
          /^<!-- afktory -->\n<!-- afktory-review:id-1#0 -->\n\*\*\[IMO\]\*\* Reads twice\n\nThe second read can be stale\.$/,
        ),
      },
    ]);
  });

  test("tells the number of the inline comments in the body", async () => {
    withFinding();
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain(
      "指摘は、IMO が1件です（行コメント）。",
    );
  });

  test("does not set a status when there is a finding", async () => {
    withFinding();
    const { world, run } = setUp();

    await run();

    expect(world.statuses).toEqual([]);
  });

  test("writes a finding on a line outside of the hunks in the body, as text with its place", async () => {
    addReview("1", {
      report: report({ findings: [{ ...FINDING, line: 99 }] }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]).toMatchObject({
      comments: [],
      body: expect.stringContaining("src/cache.ts:99"),
    });
  });

  test("writes a finding for a whole file in the body, with the path only", async () => {
    addReview("1", {
      report: report({ findings: [{ ...FINDING, line: null }] }),
    });
    const { world, run } = setUp();

    await run();

    expect([
      world.created[0]?.comments,
      world.created[0]?.body.includes(
        "**[IMO]** Reads twice\n`src/cache.ts`\n",
      ),
    ]).toEqual([[], true]);
  });

  test("writes a finding on a file that is not in the diff in the body", async () => {
    addReview("1", {
      report: report({ findings: [{ ...FINDING, path: "src/other.ts" }] }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.comments).toEqual([]);
  });

  test("reads back the ids of the comments and keeps them for the pull request", async () => {
    withFinding();
    const { world, run, store } = setUp();
    world.readBack = () => ({
      ok: true,
      value: [commentAt("PRRC_1"), commentAt("PRRC_2")],
    });

    await run();

    expect(store.factoryNodeIds("PR_1")).toEqual(
      new Set(["PRR_77", "PRRC_1", "PRRC_2"]),
    );
  });

  test("ties the comment that it reads back to the finding that it put into it", async () => {
    withFinding();
    const { run } = setUp();

    await run();

    expect(
      db.values(
        sql`SELECT github_node_id, finding_index FROM pull_request_review_comments`,
      ),
    ).toEqual([["PRRC_1", 0]]);
  });

  test("puts the index of the finding into the marker of each inline comment", async () => {
    addReview("1", {
      report: report({
        findings: [FINDING, { ...FINDING, title: "Reads thrice" }],
      }),
    });
    const { world, run } = setUp();

    await run();

    expect(
      world.created[0]?.comments.map(
        (comment) => parseFindingMarker(comment.body)?.index,
      ),
    ).toEqual([0, 1]);
  });

  test("ties two findings on the same line to their own indexes, whatever the order of GitHub", async () => {
    addReview("1", {
      report: report({
        findings: [FINDING, { ...FINDING, title: "Reads thrice" }],
      }),
    });
    const { world, run } = setUp();
    world.readBack = () => ({
      ok: true,
      value: [commentAt("PRRC_2", 1), commentAt("PRRC_1", 0)],
    });

    await run();

    expect(
      db.values(
        sql`SELECT github_node_id, finding_index FROM pull_request_review_comments ORDER BY github_node_id`,
      ),
    ).toEqual([
      ["PRRC_1", 0],
      ["PRRC_2", 1],
    ]);
  });

  test("keeps the plan of the inline comments when the read-back is done in a later round", async () => {
    withFinding();
    const { world, run } = setUp();
    world.readBack = () => ({ ok: false, failure: "gh_network" });
    await run();
    world.readBack = () => ({ ok: true, value: [commentAt("PRRC_1")] });

    await run();

    expect(
      db.values(
        sql`SELECT github_node_id, finding_index FROM pull_request_review_comments`,
      ),
    ).toEqual([["PRRC_1", 0]]);
  });

  test("reads the comments again in a later round when the read-back failed", async () => {
    withFinding();
    const { world, run, store } = setUp();
    world.readBack = () => ({ ok: false, failure: "gh_network" });
    await run();
    world.readBack = () => ({ ok: true, value: [commentAt("PRRC_1")] });

    await run();

    expect(store.factoryNodeIds("PR_1")).toEqual(new Set(["PRR_77", "PRRC_1"]));
  });

  test("ends the round when the read-back hits a rate limit", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    addReview("2", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot() });
    world.readBack = () => ({ ok: false, failure: "gh_rate_limited" });

    await run();
    await run();

    expect(world.created).toHaveLength(1);
  });

  test("keeps the review as posted when a comment cannot be read back because the review is gone", async () => {
    withFinding();
    const { world, run, logs } = setUp();
    world.readBack = () => ({ ok: true, value: null });

    await run();

    expect(logs).toContain(
      "Could not read back the comments of the review of acme/blog#1: the review is not readable; recorded as read",
    );
  });

  test("records the read-back of a review that is gone as done, so that it is not read again", async () => {
    withFinding();
    const { world, run, store } = setUp();
    world.readBack = () => ({ ok: true, value: null });

    await run();

    expect(store.listUnreadComments()).toEqual([]);
  });

  test("keeps the review as posted when a later read of the comments throws", async () => {
    withFinding();
    const { world, run } = setUp();
    world.readBack = () => ({ ok: false, failure: "gh_network" });
    await run();
    world.readBack = () => {
      throw new Error("boom");
    };

    await run();

    expect(state()).toBe("posted");
  });

  test("stops the round when a later read of the comments hits a rate limit", async () => {
    withFinding();
    const { world, run } = setUp();
    world.readBack = () => ({ ok: false, failure: "gh_network" });
    await run();
    addReview("2", { report: report({ findings: [FINDING] }) });
    world.readBack = () => ({ ok: false, failure: "gh_rate_limited" });

    await run();

    expect(world.created).toHaveLength(1);
  });
});

describe("the mode of posting", () => {
  test("posts a review of a pull request of another person as a draft", async () => {
    addReview();
    const { world, run } = setUp();
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ authorId: "U_other" }),
    });

    await run();

    expect([world.created[0]?.draft, post()?.state, world.statuses]).toEqual([
      true,
      "posted_draft",
      [],
    ]);
  });

  test("posts a review of a pull request of a fork as a draft even when it is the own", async () => {
    addReview();
    const { world, run } = setUp();
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ isCrossRepository: true }),
    });

    await run();

    expect(world.created[0]?.draft).toBe(true);
  });

  test("posts a review of another person at once when the setting is none", async () => {
    addReview("1", { draftPolicy: "none" });
    const { world, run } = setUp();
    world.settings = { ...world.settings, reviewDraft: "none" };
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ authorId: "U_other" }),
    });

    await run();

    expect([world.created[0]?.draft, post()?.state]).toEqual([false, "posted"]);
  });

  test("keeps the stricter policy of the run when the setting was loosened after the preparation", async () => {
    addReview("1", { draftPolicy: "others" });
    const { world, run } = setUp();
    world.settings = { ...world.settings, reviewDraft: "none" };
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ authorId: "U_other" }),
    });

    await run();

    expect(world.created[0]?.draft).toBe(true);
  });

  test("keeps the stricter current setting when the setting was tightened after the preparation", async () => {
    addReview("1", { draftPolicy: "none" });
    const { world, run } = setUp();
    world.settings = { ...world.settings, reviewDraft: "all" };

    await run();

    expect(world.created[0]?.draft).toBe(true);
  });

  test("writes a draft even for the own pull request when the setting is all", async () => {
    addReview("1", { draftPolicy: "all" });
    const { world, run } = setUp();

    await run();

    expect([world.created[0]?.draft, post()?.state]).toEqual([
      true,
      "posted_draft",
    ]);
  });
});

describe("the review of a run that executed the code", () => {
  test("says that the code was not run when the report says so", async () => {
    addReview("1", {
      mode: "executing",
      report: report({ mode: "executing", executed: true, ranPrCode: false }),
    });
    const { world, run } = setUp();

    await run();

    const body = world.created[0]?.body;
    expect([
      body?.includes("コードは動かせましたが、動かさずに終えました。"),
      body?.includes("コードを動かして確認"),
    ]).toEqual([true, false]);
  });

  test("says in the body that the code was run", async () => {
    addReview("1", {
      mode: "executing",
      report: report({ mode: "executing", executed: true }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain("コードを動かして確認");
  });

  test("writes the reason of not running the code as text of the agent", async () => {
    addReview("1", {
      mode: "executing",
      report: report({
        mode: "executing",
        outcome: "stopped",
        stopReason: "The build script is odd.",
      }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain(
      "コードを動かさなかった理由（エージェントが書いた文）:\n\nThe build script is odd.",
    );
  });

  test("never says that there is no finding for a review that stopped", async () => {
    addReview("1", {
      mode: "executing",
      report: report({
        mode: "executing",
        outcome: "stopped",
        stopReason: "The build script is odd.",
        findings: [],
      }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).not.toContain("指摘はありません");
  });

  test("sets no status for a review that stopped", async () => {
    addReview("1", {
      mode: "executing",
      report: report({
        mode: "executing",
        outcome: "stopped",
        stopReason: "The build script is odd.",
        findings: [],
      }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.statuses).toEqual([]);
  });

  test("folds what was checked, as text that went through the rewriting", async () => {
    addReview("1", {
      report: report({ checked: ["Read </details> in ~/a"] }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain(
      "<details>\n<summary>レビュー全体で確認したこと</summary>\n\n- Read &lt;/details> in ~/a\n\n</details>",
    );
  });

  test("tells a failed CI in the headline", async () => {
    addReview("1", { report: report({ ciFailed: true, aspects: null }) });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain("## ❌ CI が失敗しています");
  });

  test("writes what was not checked", async () => {
    addReview("1", {
      report: report({ unverified: ["The tests were not run"] }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain("> - The tests were not run");
  });

  test("does not check the reads of a run that could run the code", async () => {
    addReview("1", {
      mode: "executing",
      reads: { reads: 3, matched: 3, outside: 3, unconfirmed: 0, unknown: 0 },
    });
    const { world, run } = setUp();

    await run();

    expect(state()).toBe("posted");
    expect(world.created).toHaveLength(1);
  });
});

describe("the gate on the reads of a read-only run", () => {
  test("holds a review whose agent read outside of the worktree, and calls nothing", async () => {
    addReview("1", {
      reads: { reads: 3, matched: 3, outside: 1, unconfirmed: 0, unknown: 0 },
    });
    const { world, run } = setUp();

    await run();

    expect([
      post()?.state,
      post()?.reason,
      world.created.length,
      world.snapshotReads,
    ]).toEqual(["held", "reads_outside", 0, 0]);
  });

  test("holds a review whose reads were not audited", async () => {
    addReview();
    db.run(sql`UPDATE pull_request_reviews SET reads_audited = 0`);
    const { world, run } = setUp();

    await run();

    expect([post()?.reason, world.created.length]).toEqual([
      "reads_unconfirmed",
      0,
    ]);
  });

  test("holds a review of a run that did not launch the agent, for it cannot be checked", async () => {
    addReview();
    db.run(
      sql`UPDATE pull_request_reviews SET reads_started = 0, reads_audited = 0`,
    );
    const { run } = setUp();

    await run();

    expect(post()?.reason).toBe("reads_unconfirmed");
  });

  test("holds a review of a run that matched no call at all, for the audit may not have reached the run", async () => {
    addReview("1", {
      reads: { reads: 0, matched: 0, outside: 0, unconfirmed: 0, unknown: 0 },
    });
    const { world, run } = setUp();

    await run();

    expect([post()?.state, post()?.reason, world.created.length]).toEqual([
      "held",
      "reads_unconfirmed",
      0,
    ]);
  });

  test("writes a review that read no file but matched calls of the GitHub tools", async () => {
    addReview("1", {
      reads: { reads: 0, matched: 2, outside: 0, unconfirmed: 0, unknown: 0 },
    });
    const { world, run } = setUp();

    await run();

    expect([post()?.state, world.created.length]).toEqual(["posted", 1]);
  });

  test("holds a review whose calls and results could not be matched, for it is not outside", async () => {
    addReview("1", {
      reads: { reads: 3, matched: 2, outside: 0, unconfirmed: 1, unknown: 0 },
    });
    const { world, run } = setUp();

    await run();

    expect([post()?.state, post()?.reason, world.created.length]).toEqual([
      "held",
      "reads_unconfirmed",
      0,
    ]);
  });

  test("holds a review whose output had a form that is not known", async () => {
    addReview("1", {
      reads: { reads: 3, matched: 3, outside: 0, unconfirmed: 0, unknown: 1 },
    });
    const { world, run } = setUp();

    await run();

    expect([post()?.state, post()?.reason, world.created.length]).toEqual([
      "held",
      "reads_unknown_form",
      0,
    ]);
  });

  test("does not write a draft either", async () => {
    addReview("1", {
      reads: { reads: 1, matched: 1, outside: 1, unconfirmed: 0, unknown: 0 },
    });
    const { world, run } = setUp();
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ authorId: "U_other" }),
    });

    await run();

    expect(world.created).toEqual([]);
  });

  test("does not try a held review again", async () => {
    addReview("1", {
      reads: { reads: 1, matched: 1, outside: 1, unconfirmed: 0, unknown: 0 },
    });
    const { world, run } = setUp();
    await run();
    db.run(sql`UPDATE pull_request_reviews SET reads_outside = 0`);

    await run();

    expect([post()?.state, world.created.length]).toEqual(["held", 0]);
  });
});

describe("the gates on the text of the agent", () => {
  test.each<[string, string]>([
    [
      "a user name of this Mac as a part of a path",
      "It is in /home/tester/app",
    ],
    [
      "a folder that only looks like the home folder",
      "It reads /Users/tester2/x",
    ],
  ])("holds a review with %s in the summary", async (_case, summary) => {
    addReview("1", { report: report({ summary }) });
    const { world, run } = setUp();

    await run();

    expect([post()?.state, post()?.reason, world.created.length]).toEqual([
      "held",
      "local_path",
      0,
    ]);
  });

  test("writes the folders of this Mac under a short name instead of holding the review", async () => {
    addReview("1", {
      report: report({
        summary:
          "It reads /Users/tester/.local/share/afk/runs/1/a.ts and /Users/tester/work/b.ts.",
      }),
    });
    const { world, run } = setUp();

    await run();

    expect([post()?.state, world.created[0]?.body]).toEqual([
      "posted",
      expect.stringContaining(
        "It reads AFKTORY_DATA/runs/1/a.ts and ~/work/b.ts.",
      ),
    ]);
  });

  test("replaces the folders of this Mac in the path of a finding", async () => {
    addReview("1", {
      report: report({
        findings: [{ ...FINDING, path: "/Users/tester/work/a.ts", line: null }],
      }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain("`~/work/a.ts`");
  });

  test("holds a review with a path of this Mac in the title of a finding", async () => {
    addReview("1", {
      report: report({
        findings: [{ ...FINDING, title: "see /home/tester/x" }],
      }),
    });
    const { run } = setUp();

    await run();

    expect(post()?.reason).toBe("local_path");
  });

  test("holds a review with a path of this Mac in what was not checked", async () => {
    addReview("1", { report: report({ unverified: ["/home/tester/x"] }) });
    const { run } = setUp();

    await run();

    expect(post()?.reason).toBe("local_path");
  });

  test("holds a review whose rewriting does not settle", async () => {
    // 書き換えた名前が、また同じパスに当たる。書き換えが、いつまでも落ち着かない。
    addReview("1", { report: report({ summary: "see /Users/tester" }) });
    const { world, run } = setUp({
      folders: [{ path: "/Users/tester", placeholder: "/Users/tester/a" }],
      people: [],
      userName: "tester",
    });

    await run();

    expect([post()?.reason, world.created.length]).toEqual([
      "mention_found",
      0,
    ]);
  });

  test("shows a tag in a title as text, so that it does not join the path after it", async () => {
    // 題の `<a href="` と、場所の行の `x">` が、つながって、1つのタグになりうる。題の `<` を文字にするので、つながらない。
    addReview("1", {
      report: report({
        findings: [
          {
            ...FINDING,
            title: '<a href="',
            path: 'x">@types/y.ts',
            line: null,
          },
        ],
      }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain('&lt;a href="\n`x">@types/y.ts`');
  });

  test("holds a review in which the scan found a secret", async () => {
    addReview();
    const { world, run } = setUp();
    world.leak = { kind: "found", findings: [] };

    await run();

    expect([post()?.reason, world.created.length]).toEqual(["leak_found", 0]);
  });

  test("scans the lines of a CI log that the report quotes, and holds them", async () => {
    const line = "npm config set token=a-value-from-the-log";
    addReview("1", {
      report: report({
        findings: [{ ...FINDING, body: `CI の出力: ${line}` }],
      }),
    });
    const { world, run } = setUp();
    world.leak = { kind: "found", findings: [] };

    await run();

    expect(world.scanned[0]).toContain(line);
    expect([post()?.reason, world.created.length]).toEqual(["leak_found", 0]);
  });

  test("does not hold a review whose scan could not finish, and tries again after a delay", async () => {
    addReview();
    const { world, run } = setUp();
    world.leak = { kind: "failed", detail: "no betterleaks" };
    await run();
    world.leak = { kind: "clean" };
    world.now = new Date(START.getTime() + READ_RETRY_BASE_MS + 1000);

    await run();

    expect([post()?.state, world.created.length]).toEqual(["posted", 1]);
  });

  test("leaves no record while the scan cannot finish", async () => {
    addReview();
    const { world, run } = setUp();
    world.leak = { kind: "failed", detail: "no betterleaks" };

    await run();

    expect([post(), world.created.length]).toEqual([null, 0]);
  });

  test("does not scan the same text again in a later round", async () => {
    addReview();
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: false, failure: "gh_network" });
    await run();
    world.now = new Date(START.getTime() + READ_RETRY_BASE_MS + 1000);

    await run();

    expect(world.scanned).toHaveLength(1);
  });

  test("scans the text of the agent", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();

    await run();

    expect(world.scanned[0]).toContain("Reads twice");
  });

  test("does not read the pull request of a review that is held", async () => {
    addReview("1", {
      report: report({ summary: "See /home/tester/x" }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.snapshotReads).toBe(0);
  });
});

describe("the check of the pull request before posting", () => {
  test.each<[string, Partial<PullRequestSnapshot>, ReviewPostReason]>([
    ["is closed", { state: "closed" }, "pull_request_closed"],
    ["is merged", { state: "merged" }, "pull_request_merged"],
    [
      "is of another repository",
      { repositoryId: "R_2" },
      "repository_unregistered",
    ],
    ["lost the label", { labels: [], events: [] }, "label_missing"],
    [
      "has the label put by another",
      {
        events: [
          {
            kind: "labeled",
            label: "afk-agent",
            at: new Date("2026-12-09T09:00:00.000Z"),
            actor: { kind: "user", id: "U_other" },
            labelUpdatedAt: new Date("2026-12-01T00:00:00.000Z"),
          },
        ],
      },
      "label_not_yours",
    ],
  ])(
    "skips a review of a pull request that %s",
    async (_case, override, reason) => {
      addReview();
      const { world, run } = setUp();
      world.snapshot = () => ({ ok: true, value: snapshot(override) });

      await run();

      expect([post()?.state, post()?.reason, world.created.length]).toEqual([
        "skipped",
        reason,
        0,
      ]);
    },
  );

  test("skips a review of a pull request that GitHub does not return", async () => {
    addReview();
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: null });

    await run();

    expect(post()?.reason).toBe("pull_request_unreadable");
  });

  test("skips a review whose item has no product any more", async () => {
    addReview();
    createSqliteProductRepository(db, {
      clock: systemClock,
      entry: "api",
    }).markDeleted("p1", START);
    const { world, run } = setUp();

    await run();

    expect([post()?.reason, world.created.length]).toEqual([
      "repository_unregistered",
      0,
    ]);
  });

  test("does not write the record of a review whose item is deleted", async () => {
    addReview();
    createSqliteWorkItemRepository(db).markDeleted("item-1", START);
    const { world, run } = setUp();

    await run();

    expect([post(), world.created.length]).toEqual([null, 0]);
  });

  test("writes nothing when the item is deleted while the review is prepared", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.diff = () => {
      createSqliteWorkItemRepository(db).markDeleted("item-1", START);
      return { ok: true, value: new Map() };
    };

    await run();

    expect([post(), world.created.length]).toEqual([null, 0]);
  });

  test("writes nothing when another round took the right to post", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run, store } = setUp();
    world.diff = () => {
      store.begin({ reviewId: "review-1", postId: "id-other" }, START);
      return { ok: true, value: new Map() };
    };

    await run();

    expect([state(), world.created.length]).toEqual(["posting", 0]);
  });

  test("does not write the review when the repository is no longer registered", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.diff = () => {
      db.run(sql`DELETE FROM repositories`);
      return { ok: true, value: new Map() };
    };

    await run();

    expect([post()?.reason, world.created.length]).toEqual([
      "repository_unregistered",
      0,
    ]);
  });

  test("skips the review when the pull request is closed between the two reads", async () => {
    addReview();
    const { world, run } = setUp();
    let reads = 0;
    world.snapshot = () => {
      reads += 1;
      return {
        ok: true,
        value: snapshot(reads === 1 ? {} : { state: "closed" }),
      };
    };

    await run();

    expect([post()?.reason, world.created.length]).toEqual([
      "pull_request_closed",
      0,
    ]);
  });

  test("tries again later when the head moves between the two reads", async () => {
    addReview();
    const { world, run } = setUp();
    let reads = 0;
    world.snapshot = () => {
      reads += 1;
      return {
        ok: true,
        value: snapshot({ headSha: reads === 1 ? HEAD : MOVED }),
      };
    };

    await run();

    expect([post(), world.created.length]).toEqual([null, 0]);
  });

  test("skips a review that is older than the window", async () => {
    addReview("1", {
      finishedAt: new Date(START.getTime() - POST_WINDOW_MS - 1000),
    });
    const { world, run, store } = setUp();
    store.disable();
    store.enabledAt(new Date(0));

    await run();

    expect([post()?.reason, world.created.length]).toEqual([
      "window_expired",
      0,
    ]);
  });
});

describe("reading failures", () => {
  test("tries a review later when the pull request cannot be read, and not again at once", async () => {
    addReview();
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: false, failure: "gh_network" });
    await run();
    world.snapshot = () => ({ ok: true, value: snapshot() });

    await run();

    expect([post(), world.created.length]).toEqual([null, 0]);
  });

  test("tries the review again after the delay", async () => {
    addReview();
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: false, failure: "gh_network" });
    await run();
    world.snapshot = () => ({ ok: true, value: snapshot() });
    world.now = new Date(START.getTime() + 3 * 60 * 1000);

    await run();

    expect(state()).toBe("posted");
  });

  test("ends the round when a read hits a rate limit, and stays quiet for a while", async () => {
    addReview("1");
    addReview("2");
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: false, failure: "gh_rate_limited" });
    await run();
    world.snapshot = () => ({ ok: true, value: snapshot() });
    world.now = new Date(START.getTime() + RATE_LIMIT_BACKOFF_MS - 1);

    await run();

    expect(world.created).toEqual([]);
  });

  test("works again after the backoff", async () => {
    addReview("1");
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: false, failure: "gh_rate_limited" });
    await run();
    world.snapshot = () => ({ ok: true, value: snapshot() });
    world.now = new Date(START.getTime() + RATE_LIMIT_BACKOFF_MS);

    await run();

    expect(world.created).toHaveLength(1);
  });

  test("tries later when the second read of the pull request fails", async () => {
    addReview();
    const { world, run } = setUp();
    let reads = 0;
    world.snapshot = () => {
      reads += 1;
      return reads === 1
        ? { ok: true, value: snapshot() }
        : { ok: false, failure: "gh_network" };
    };

    await run();

    expect([post(), world.created.length]).toEqual([null, 0]);
  });

  test("tries later when the diff cannot be read", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.diff = () => ({ ok: false, failure: "gh_timeout" });

    await run();

    expect(world.created).toEqual([]);
  });

  test("tries later when GitHub does not show the diff", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run, logs } = setUp();
    world.diff = () => ({ ok: true, value: null });

    await run();

    expect(logs).toContain(
      "Skipped the review of acme/blog#1 for now: the diff is not readable",
    );
  });

  test("tries later when the reviews of the user cannot be read", async () => {
    addReview();
    const { world, run } = setUp();
    world.viewerReviews = () => ({ ok: false, failure: "gh_timeout" });

    await run();

    expect(world.created).toEqual([]);
  });

  test("leaves out a review whose stored record is not valid, and says so", async () => {
    addReview();
    const { world, run, logs, store } = setUp();
    store.settle(
      { reviewId: "review-1", postId: "post-x" },
      { state: "waiting_pending_review", reason: null },
      START,
    );
    db.run(sql`UPDATE pull_request_review_posts SET reason = 'odd'`);

    await run();

    expect([world.created.length, logs]).toEqual([
      0,
      ["Left out the review review-1: a stored row is not valid"],
    ]);
  });

  test("does not stop the other reviews when one of them throws", async () => {
    addReview("1");
    addReview("2");
    const { world, run, logs } = setUp();
    world.snapshot = () => {
      throw new Error("boom with a body");
    };

    await run();

    expect(logs).toEqual([
      "Failed to post the review review-1 (acme/blog#1); going on with the next review (Error)",
      "Failed to post the review review-2 (acme/blog#2); going on with the next review (Error)",
    ]);
  });
});

describe("a pull request that moved after the review", () => {
  function headMoved(): boolean | null | undefined {
    return createSqliteReviewPostStore(db).listByWorkItem("item-1").get("run-1")
      ?.post?.headMoved;
  }

  test("records that the head had moved when the post is written", async () => {
    addReview();
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });

    await run();

    expect(headMoved()).toBe(true);
  });

  test("records that the head had not moved when the post is written", async () => {
    addReview();
    const { run } = setUp();

    await run();

    expect(headMoved()).toBe(false);
  });

  test("writes a finding on a line of the reviewed version as a line comment on the reviewed commit", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });

    await run();

    expect(world.created[0]).toMatchObject({
      commitId: HEAD,
      comments: [{ path: "src/cache.ts", line: 12 }],
    });
  });

  test("says in the body that the head moved, and that the finding is on a line", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });

    await run();

    expect(world.created[0]?.body).toContain(
      "レビューした後に PR の先頭が動きました。",
    );
  });

  test("reads the diff of the reviewed commit against the base of the pull request", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ headSha: MOVED, baseRefName: "release/1" }),
    });

    await run();

    expect(world.diffAtGiven).toEqual([{ base: "release/1", sha: HEAD }]);
  });

  test("does not read the current diff of a pull request that moved", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    let diffReads = 0;
    world.diff = () => {
      diffReads += 1;
      return { ok: true, value: new Map() };
    };
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });

    await run();

    expect(diffReads).toBe(0);
  });

  test("does not read the diff of the reviewed commit when the pull request did not move", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();

    await run();

    expect(world.diffAtGiven).toEqual([]);
  });

  test("does not read the diff of the reviewed commit when there is no finding", async () => {
    addReview();
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });

    await run();

    expect(world.diffAtGiven).toEqual([]);
  });

  test("writes a finding on a line that the reviewed version does not have as text", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });
    world.diffAt = () => ({
      ok: true,
      value: new Map([["src/cache.ts", new Set([1, 2])]]),
    });

    await run();

    expect(world.created[0]).toMatchObject({
      commitId: HEAD,
      comments: [],
      body: expect.stringContaining("src/cache.ts:12"),
    });
  });

  test("writes the findings as text when the pull request has no base branch name", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ headSha: MOVED, baseRefName: null }),
    });

    await run();

    expect([
      world.diffAtGiven,
      world.created[0]?.comments,
      world.created[0]?.body.includes("src/cache.ts:12"),
    ]).toEqual([[], [], true]);
  });

  test("writes the findings as text, and does not wait, when GitHub refuses to compare the reviewed commit", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run, logs } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });
    world.diffAt = () => ({ ok: true, value: null });

    await run();

    expect([
      world.created[0]?.comments,
      world.created[0]?.body.includes("src/cache.ts:12"),
      state(),
      logs,
    ]).toEqual([
      [],
      true,
      "posted",
      [
        "Writing every finding of the review of acme/blog#1 in the body: GitHub refused to compare the reviewed commit",
        "Posted the review of acme/blog#1 (sent)",
      ],
    ]);
  });

  test.each(["gh_timeout", "gh_network", "gh_unexpected"] as const)(
    "writes the findings as text, in the first round, when the diff of the reviewed commit cannot be read (%s)",
    async (failure) => {
      addReview("1", { report: report({ findings: [FINDING] }) });
      const { world, run, logs } = setUp();
      world.snapshot = () => ({
        ok: true,
        value: snapshot({ headSha: MOVED }),
      });
      world.diffAt = () => ({ ok: false, failure });

      await run();

      expect([
        world.created[0]?.commitId,
        world.created[0]?.comments,
        world.created[0]?.body.includes("src/cache.ts:12"),
        state(),
        logs[0],
      ]).toEqual([
        HEAD,
        [],
        true,
        "posted",
        `Writing every finding of the review of acme/blog#1 in the body: could not read the diff of the reviewed commit (${failure})`,
      ]);
    },
  );

  test("writes the findings as text in the first round even when every read of the diff keeps failing", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });
    world.diffAt = () => ({ ok: false, failure: "gh_unexpected" });

    await run();
    await run();

    expect([world.diffAtGiven.length, world.created.length]).toEqual([1, 1]);
  });

  test.each(["gh_missing", "gh_unauthenticated", "gh_token_rejected"] as const)(
    "tries later when gh cannot be used to read the diff of the reviewed commit (%s)",
    async (failure) => {
      addReview("1", { report: report({ findings: [FINDING] }) });
      const { world, run, logs } = setUp();
      world.snapshot = () => ({
        ok: true,
        value: snapshot({ headSha: MOVED }),
      });
      world.diffAt = () => ({ ok: false, failure });

      await run();

      expect([world.created, post(), logs]).toEqual([
        [],
        null,
        [
          `Skipped the review of acme/blog#1 for now: could not read the diff of the reviewed commit (${failure})`,
        ],
      ]);
    },
  );

  test("writes nothing when the network is down and the diff of the reviewed commit was not read", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    let reads = 0;
    world.snapshot = () => {
      reads += 1;
      return reads === 1
        ? { ok: true, value: snapshot({ headSha: MOVED }) }
        : { ok: false, failure: "gh_network" };
    };
    world.diffAt = () => ({ ok: false, failure: "gh_network" });

    await run();

    expect([world.created, post()]).toEqual([[], null]);
  });

  test("stops the round when the limit of requests is hit while it reads the diff of the reviewed commit", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    addReview("2", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });
    world.diffAt = () => ({ ok: false, failure: "gh_rate_limited" });

    await run();

    expect(world.diffAtGiven).toHaveLength(1);
  });

  test("writes the findings again as text, without the commit, when GitHub refuses the old commit with line comments", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });
    world.creates.push(() => ({ ok: false, outcome: "commit_rejected" }));

    await run();

    expect(
      world.created.map((input) => [
        input.commitId,
        input.comments.length,
        input.body.includes("src/cache.ts:12"),
      ]),
    ).toEqual([
      [HEAD, 1, false],
      [null, 0, true],
    ]);
  });

  test("writes the findings again as text on the reviewed commit when GitHub cannot resolve a line", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });
    world.creates.push(() => ({ ok: false, outcome: "unresolvable" }));

    await run();

    expect([
      world.created.map((input) => [input.commitId, input.comments.length]),
      post()?.reason,
    ]).toEqual([
      [
        [HEAD, 1],
        [HEAD, 0],
      ],
      "body_only",
    ]);
  });

  test("records the line comments that it wrote after the head had moved", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });

    await run();

    expect(inlineFindingsOf()).toBe(
      '[{"index":0,"path":"src/cache.ts","line":12}]',
    );
  });

  test("writes again without the commit when GitHub refuses the old commit", async () => {
    addReview();
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });
    world.creates.push(() => ({ ok: false, outcome: "commit_rejected" }));

    await run();

    expect([
      world.created.map((input) => input.commitId),
      post()?.state,
      post()?.reason,
    ]).toEqual([[HEAD, null], "posted", "commit_rejected"]);
  });

  test("fails when GitHub refuses the commit and the second call fails too", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "commit_rejected" }));
    world.creates.push(() => ({ ok: false, outcome: "commit_rejected" }));

    await run();

    expect(post()).toMatchObject({ state: "failed", reason: "rejected" });
  });
});

describe("a review that GitHub refuses", () => {
  test("writes the findings again in the body when a line cannot be resolved, with a pause between", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run, pauses } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unresolvable" }));

    await run();

    expect([
      world.created.map((input) => input.comments.length),
      world.created[1]?.body.includes("src/cache.ts:12"),
      post()?.state,
      post()?.reason,
      pauses.length > 0,
    ]).toEqual([[1, 0], true, "posted", "body_only", true]);
  });

  test("does not read back comments of a review that was written in the body", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run, store } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unresolvable" }));

    await run();

    expect(store.factoryNodeIds("PR_1")).toEqual(new Set(["PRR_77"]));
  });

  test("records that no line comment was written when it writes the findings again in the body", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unresolvable" }));

    await run();

    expect(inlineFindingsOf()).toBe("[]");
  });

  test("keeps the record of the line comments that it wrote when no write is refused", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { run } = setUp();

    await run();

    expect(inlineFindingsOf()).toBe(
      '[{"index":0,"path":"src/cache.ts","line":12}]',
    );
  });

  test("records that no line comment was written when it writes again without the commit", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });
    world.creates.push(() => ({ ok: false, outcome: "commit_rejected" }));

    await run();

    expect(inlineFindingsOf()).toBe("[]");
  });

  test("lets the answer of the fix run reach the conversation, and not a thread, for a finding written again in the body", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unresolvable" }));
    await run();
    seedReplyRequest(db, {
      item: "fix-item",
      entries: [
        {
          id: "f1",
          kind: "review_finding",
          reply: { kind: "fix", body: "Read once." },
          finding: {
            path: "src/cache.ts",
            line: 12,
            index: 0,
            existingReviewRun: "run-1",
          },
        },
      ],
    });
    const written: string[] = [];
    const events: string[] = [];
    const replyStore = createSqliteReplyPostStore(db);
    replyStore.enabledAt(new Date(FIX_FINISHED_AT.getTime() - 3_600_000));
    const reply = createPostGithubReplies({
      onFailure: () => {},
      settings: { get: () => world.settings },
      store: replyStore,
      comments: {
        readPullRequest: async () => ({
          ok: true,
          value: {
            viewerId: "U_me",
            pullRequest: {
              id: "PR_node",
              author: { kind: "user", id: "U_me" },
              headSha: FIX_PUSHED_SHA,
              state: "OPEN",
            },
            comments: [],
            truncated: false,
          },
        }),
        readPullRequestHead: async () => ({
          ok: true,
          value: { id: "PR_node", state: "OPEN", headSha: FIX_PUSHED_SHA },
        }),
      },
      replies: {
        replyToThread: async () => {
          events.push("thread");
          return { ok: false, outcome: "rejected" };
        },
        commentOnPullRequest: async (input) => {
          events.push("comment");
          written.push(input.body);
          return {
            ok: true,
            comment: {
              nodeId: "IC_1",
              url: "https://github.com/acme/web/pull/7#issuecomment-1",
            },
          };
        },
        hideReview: async () => ({ ok: true }),
        resolveThread: async () => {
          events.push("resolve");
          return { ok: true };
        },
      },
      leaks: { scanText: async () => ({ kind: "clean" }) },
      runs: createSqliteRunRepository(db),
      local: LOCAL,
      markdown: createPostTextPreparer(),
      clock: { now: () => new Date(FIX_FINISHED_AT.getTime() + 60_000) },
      pause: async () => {},
      idGenerator: { generate: () => `reply-id-${(world.ids += 1)}` },
      log: () => {},
    });

    await reply();

    expect([
      events,
      written[0]?.includes(
        "返信先: https://github.com/acme/web/pull/7#pullrequestreview-77",
      ),
      db.values(sql`SELECT entry_id, state, reason FROM github_posts`),
    ]).toEqual([["comment"], true, [["f1", "posted", null]]]);
  });

  test("keeps the record of the line comments that it wrote when the read-back finds no line comment", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.readBack = () => ({ ok: true, value: [] });

    await run();

    expect(inlineFindingsOf()).toBe(
      '[{"index":0,"path":"src/cache.ts","line":12}]',
    );
  });

  test("keeps the record of the line comments when the review cannot be read", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.readBack = () => ({ ok: true, value: null });

    await run();

    expect(inlineFindingsOf()).toBe(
      '[{"index":0,"path":"src/cache.ts","line":12}]',
    );
  });

  test("keeps the record of the line comments when a review that was not known is found, its read-back fails, and a later read-back finds none", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "COMMENTED",
            body: reviewMarker("id-1"),
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });
    world.readBack = () => ({ ok: false, failure: "gh_network" });
    await run();
    world.readBack = () => ({ ok: true, value: [] });
    world.now = new Date(world.now.getTime() + READ_RETRY_BASE_MS);

    await run();

    // 次の回の読み直しは、結果を見ていない事実を持たない。控えは、そのままにする。
    expect(inlineFindingsOf()).toBe(
      '[{"index":0,"path":"src/cache.ts","line":12}]',
    );
  });

  test("records that the review is in the body when a review that was not known is found with no line comment", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "COMMENTED",
            body: reviewMarker("id-1"),
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });
    world.readBack = () => ({ ok: true, value: [] });

    await run();

    expect(inlineFindingsOf()).toBe("[]");
  });

  test("tries only once more", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unresolvable" }));
    world.creates.push(() => ({ ok: false, outcome: "unresolvable" }));

    await run();

    expect([world.created.length, state()]).toEqual([2, "failed"]);
  });

  test("treats a line that cannot be resolved as a refusal when there are no comments", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unresolvable" }));

    await run();

    expect([world.created.length, post()?.reason]).toEqual([1, "rejected"]);
  });

  test("tries a refusal again after the delay, up to three attempts", async () => {
    addReview();
    const { world, run } = setUp();
    for (let i = 0; i < 4; i += 1) {
      world.creates.push(() => ({ ok: false, outcome: "rejected" }));
    }
    await run();
    for (let i = 0; i < 3; i += 1) {
      world.now = new Date(world.now.getTime() + POST_RETRY_DELAY_MS);
      await run();
    }

    expect([world.created.length, post()?.attempts]).toEqual([3, 3]);
  });

  test("does not try a refusal again before the delay", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "rejected" }));
    await run();
    const reads = world.snapshotReads;

    await run();

    expect(world.snapshotReads).toBe(reads);
  });

  test("ends the round on a rate limit and does not count the attempt", async () => {
    addReview("1");
    addReview("2");
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "rate_limited" }));

    await run();

    expect([
      world.created.length,
      post()?.state,
      post()?.reason,
      post()?.attempts,
    ]).toEqual([1, "failed", "rate_limited", 0]);
  });
});

describe("the pending review of the user", () => {
  const PENDING: ViewerReviews = {
    reviews: [
      {
        nodeId: "PRR_p",
        databaseId: 5,
        state: "PENDING",
        body: "the draft of the user",
        url: "https://github.com/acme/blog/pull/1#pullrequestreview-5",
      },
    ],
    complete: true,
  };

  test("waits without a call, and does not count an attempt", async () => {
    addReview();
    const { world, run, logs } = setUp();
    world.viewerReviews = () => ({ ok: true, value: PENDING });

    await run();

    expect([
      world.created.length,
      post()?.state,
      post()?.attempts,
      logs,
    ]).toEqual([
      0,
      "waiting_pending_review",
      0,
      [
        "Waiting to post the review of acme/blog#1: a pending review of the user exists on the pull request",
      ],
    ]);
  });

  test("writes the log of waiting once", async () => {
    addReview();
    const { world, run, logs } = setUp();
    world.viewerReviews = () => ({ ok: true, value: PENDING });

    await run();
    await run();

    expect(logs).toHaveLength(1);
  });

  test("posts in a later round when the pending review is gone", async () => {
    addReview();
    const { world, run } = setUp();
    world.viewerReviews = () => ({ ok: true, value: PENDING });
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: { reviews: [], complete: true },
    });

    await run();

    expect([state(), post()?.attempts]).toEqual(["posted", 1]);
  });

  test("goes back to waiting when GitHub says that a pending review exists", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "pending_exists" }));

    await run();

    expect([post()?.state, post()?.attempts]).toEqual([
      "waiting_pending_review",
      0,
    ]);
  });

  test("does not wait for a review that is not pending", async () => {
    addReview();
    const { world, run } = setUp();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: PENDING.reviews.map((review) => ({
          ...review,
          state: "COMMENTED",
        })),
        complete: true,
      },
    });

    await run();

    expect(state()).toBe("posted");
  });

  test("goes on when the pull request cannot be found while looking for the reviews", async () => {
    addReview();
    const { world, run } = setUp();
    world.viewerReviews = () => ({ ok: true, value: null });

    await run();

    expect(state()).toBe("posted");
  });

  test("abandons a review that waited longer than the window", async () => {
    addReview();
    const { world, run } = setUp();
    world.viewerReviews = () => ({ ok: true, value: PENDING });
    await run();
    world.now = new Date(START.getTime() + POST_WINDOW_MS + 1000);

    await run();

    expect([post()?.state, post()?.reason]).toEqual([
      "skipped",
      "waiting_expired",
    ]);
  });

  test("says that the draft that blocks the review is the one that the factory wrote", async () => {
    addReview();
    const { world, run } = setUp();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        ...PENDING,
        reviews: [
          {
            nodeId: "PRR_p",
            databaseId: 5,
            state: "PENDING",
            url: REVIEW_URL,
            body: `text\n${reviewMarker("old-post")}`,
          },
        ],
      },
    });

    await run();

    expect([post()?.state, post()?.reason]).toEqual([
      "waiting_pending_review",
      "factory_draft",
    ]);
  });

  test("does not read the diff or scan the text while it waits", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.viewerReviews = () => ({ ok: true, value: PENDING });
    let diffReads = 0;
    world.diff = () => {
      diffReads += 1;
      return { ok: true, value: new Map() };
    };

    await run();

    expect([diffReads, world.scanned]).toEqual([0, []]);
  });

  test("skips a review whose pull request was closed while it waits", async () => {
    addReview();
    const { world, run } = setUp();
    world.viewerReviews = () => ({ ok: true, value: PENDING });
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ state: "closed" }),
    });

    await run();

    expect([post()?.state, post()?.reason]).toEqual([
      "skipped",
      "pull_request_closed",
    ]);
  });

  test("retries the read of a waiting review in a later round when the pull request cannot be read", async () => {
    addReview();
    const { world, run } = setUp();
    world.viewerReviews = () => ({ ok: true, value: PENDING });
    world.snapshot = () => ({ ok: false, failure: "gh_network" });

    await run();

    expect(post()).toBeNull();
  });
});

// 完了にする関数を、本物の保存先でつなぐ。
function wireCompletion(world: World) {
  const item = createSqliteWorkItemRepository(db);
  const completion = createCleanReviewCompletion({
    workItems: item,
    runs: createSqliteRunRepository(db),
    pullRequests: createSqlitePullRequestIntakeStore(db),
    posts: createSqliteReviewPostStore(db),
    findingFixes: { waitOf: () => null },
    settings: { get: () => world.settings },
    clock: { now: () => world.now },
    log: () => {},
    onError: (error) => {
      throw error;
    },
  });
  world.alsoComplete = completion.complete;
  return { item, completion };
}

describe("the completion of a clean review", () => {
  test("is asked for once the review is sent", async () => {
    addReview();
    const { world, run } = setUp();

    await run();

    expect(world.completions).toEqual(["item-1"]);
  });

  test("is asked for after the comments of the review cannot be read back", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    world.readBack = () => ({ ok: false, failure: "gh_rate_limited" });

    await run();

    expect(world.completions).toEqual(["item-1"]);
  });

  test("is not asked for while the review is only a draft", async () => {
    addReview();
    const { world, run } = setUp();
    world.settings = { ...world.settings, reviewDraft: "all" };

    await run();

    expect(world.completions).toEqual([]);
  });

  test("is asked for when the user sent the draft", async () => {
    addReview();
    const { world, run } = setUp();
    world.settings = { ...world.settings, reviewDraft: "all" };
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_77",
            databaseId: 77,
            state: "COMMENTED",
            body: "text",
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });
    world.now = new Date(START.getTime() + 16 * 60 * 1000);

    await run();

    expect(world.completions).toEqual(["item-1"]);
  });

  test("is not asked for when the user threw the draft away", async () => {
    addReview();
    const { world, run } = setUp();
    world.settings = { ...world.settings, reviewDraft: "all" };
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: { reviews: [], complete: true },
    });
    world.now = new Date(START.getTime() + 16 * 60 * 1000);

    await run();

    expect(world.completions).toEqual([]);
  });

  test("is asked for when a result that was not known is found as sent", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "COMMENTED",
            body: reviewMarker("id-1"),
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });

    await run();

    expect(world.completions).toEqual(["item-1"]);
  });

  test("is not asked for when a result that was not known is found as a draft", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "PENDING",
            body: reviewMarker("id-1"),
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });

    await run();

    expect(world.completions).toEqual([]);
  });

  test("is not asked for when GitHub refuses the review", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "rejected" }));

    await run();

    expect(world.completions).toEqual([]);
  });

  test("is not asked for when the review is held at the gate", async () => {
    addReview();
    const { world, run } = setUp();
    world.leak = { kind: "found", findings: [] };

    await run();

    expect(world.completions).toEqual([]);
  });

  test("finishes the item as the factory when it is wired to the real completion", async () => {
    addReview();
    const { world, run } = setUp();
    const { item } = wireCompletion(world);

    await run();

    expect([
      item.findById("item-1")?.status,
      item.lastStatusChange("item-1"),
    ]).toEqual([
      "done",
      {
        from: "reported",
        to: "done",
        reason: "review_clean",
        runId: "run-1",
        entry: null,
      },
    ]);
  });

  test("keeps the item waiting for a person when the head had moved at the post", async () => {
    addReview();
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });
    const { item } = wireCompletion(world);

    await run();

    expect(item.findById("item-1")?.status).toBe("reported");
  });

  test("keeps the item waiting for a person when a result that was not known is found after the head had moved", async () => {
    addReview();
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ headSha: MOVED }) });
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    const { item } = wireCompletion(world);
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "COMMENTED",
            body: reviewMarker("id-1"),
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });

    await run();

    expect([state(), item.findById("item-1")?.status]).toEqual([
      "posted",
      "reported",
    ]);
  });

  test("finishes the item when a result that was not known is found after the head had not moved", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    const { item } = wireCompletion(world);
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "COMMENTED",
            body: reviewMarker("id-1"),
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });

    await run();

    expect(item.findById("item-1")?.status).toBe("done");
  });

  // 下書きを書いた後に、利用者が送ったと読み戻す世界。
  async function draftSent(moved: boolean) {
    addReview();
    const setup = setUp();
    const { world, run } = setup;
    world.settings = { ...world.settings, reviewDraft: "all" };
    if (moved) {
      world.snapshot = () => ({
        ok: true,
        value: snapshot({ headSha: MOVED }),
      });
    }
    const wired = wireCompletion(world);
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_77",
            databaseId: 77,
            state: "COMMENTED",
            body: "text",
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });
    world.now = new Date(START.getTime() + 16 * 60 * 1000);
    await run();
    return wired.item.findById("item-1")?.status;
  }

  test("finishes the item when the user sent a draft that was written with the head not moved", async () => {
    expect(await draftSent(false)).toBe("done");
  });

  test("keeps the item waiting for a person when the user sent a draft that was written after the head had moved", async () => {
    expect(await draftSent(true)).toBe("reported");
  });

  test("keeps the item waiting for a person when the post does not say whether the head had moved", async () => {
    addReview();
    const { world, run } = setUp();
    const { item } = wireCompletion(world);
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    db.run(sql`UPDATE pull_request_review_posts SET head_moved = NULL`);
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "COMMENTED",
            body: reviewMarker("id-1"),
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });

    await run();

    expect(item.findById("item-1")?.status).toBe("reported");
  });

  test("records the factory as the one that moved the item", async () => {
    addReview();
    const { world, run } = setUp();
    wireCompletion(world);

    await run();

    expect(
      db.all<{ actor: string }>(
        sql`SELECT actor FROM work_item_status_changes WHERE work_item_id = 'item-1' AND to_status = 'done'`,
      ),
    ).toEqual([{ actor: "factory" }]);
  });

  test("keeps the item waiting for a person when the review has a finding", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();
    const { item } = wireCompletion(world);

    await run();

    expect(item.findById("item-1")?.status).toBe("reported");
  });

  test("does nothing to the item when it is asked a second time", async () => {
    addReview();
    const { world, run } = setUp();
    const { item, completion } = wireCompletion(world);
    await run();

    completion.complete("item-1");

    expect(item.lastStatusChange("item-1")?.reason).toBe("review_clean");
  });
});

describe("the draft that the factory wrote", () => {
  // 下書きで書いた後に、ほかの人の PR として、もう1回の回を流す世界。
  async function drafted() {
    addReview();
    const setup = setUp();
    setup.world.settings = { ...setup.world.settings, reviewDraft: "all" };
    await setup.run();
    return setup;
  }

  const SENT_REVIEW = {
    nodeId: "PRR_77",
    databaseId: 77,
    state: "COMMENTED",
    body: "text",
    url: REVIEW_URL,
  };
  const SENT: ViewerReviews = { reviews: [SENT_REVIEW], complete: true };

  test("becomes posted when the user sent it", async () => {
    const { world, run } = await drafted();
    world.viewerReviews = () => ({ ok: true, value: SENT });
    world.now = new Date(START.getTime() + 16 * 60 * 1000);

    await run();

    expect([post()?.state, post()?.url, post()?.draft]).toEqual([
      "posted",
      REVIEW_URL,
      false,
    ]);
  });

  test("becomes discarded when the user threw it away", async () => {
    const { world, run } = await drafted();
    world.viewerReviews = () => ({
      ok: true,
      value: { reviews: [], complete: true },
    });
    world.now = new Date(START.getTime() + 16 * 60 * 1000);

    await run();

    expect(post()?.state).toBe("discarded");
  });

  test("stays a draft while it is still pending", async () => {
    const { world, run } = await drafted();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [{ ...SENT_REVIEW, state: "PENDING" }],
        complete: true,
      },
    });
    world.now = new Date(START.getTime() + 16 * 60 * 1000);

    await run();

    expect(post()?.state).toBe("posted_draft");
  });

  test("is not called discarded when the reviews were not all read", async () => {
    const { world, run } = await drafted();
    world.viewerReviews = () => ({
      ok: true,
      value: { reviews: [], complete: false },
    });
    world.now = new Date(START.getTime() + 16 * 60 * 1000);

    await run();

    expect(post()?.state).toBe("posted_draft");
  });

  test("is not read again within the interval", async () => {
    const { world, run } = await drafted();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [{ ...SENT_REVIEW, state: "PENDING" }],
        complete: true,
      },
    });
    world.now = new Date(START.getTime() + 16 * 60 * 1000);
    await run();
    world.viewerReviews = () => ({ ok: true, value: SENT });
    world.now = new Date(START.getTime() + 20 * 60 * 1000);

    await run();

    expect(post()?.state).toBe("posted_draft");
  });

  test("is left alone when the reviews cannot be read", async () => {
    const { world, run } = await drafted();
    world.viewerReviews = () => ({ ok: false, failure: "gh_network" });
    world.now = new Date(START.getTime() + 16 * 60 * 1000);

    await run();

    expect(post()?.state).toBe("posted_draft");
  });

  test("is left alone when the pull request cannot be found", async () => {
    const { world, run } = await drafted();
    world.viewerReviews = () => ({ ok: true, value: null });
    world.now = new Date(START.getTime() + 16 * 60 * 1000);

    await run();

    expect(post()?.state).toBe("posted_draft");
  });

  test("ends the round when the read hits a rate limit", async () => {
    const { world, run } = await drafted();
    addReview("2");
    world.viewerReviews = () => ({ ok: false, failure: "gh_rate_limited" });
    world.now = new Date(START.getTime() + 16 * 60 * 1000);

    await run();

    expect(state("item-2")).toBeUndefined();
  });

  test("is not watched after the watch period", async () => {
    const { world, run } = await drafted();
    world.viewerReviews = () => ({ ok: true, value: SENT });
    world.now = new Date(START.getTime() + REVIEW_DRAFT_WATCH_MS + 1000);

    await run();

    expect(post()?.state).toBe("posted_draft");
  });
});

describe("a result that is not known and not found within the period", () => {
  test("is given up, and is not read again", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.now = new Date(START.getTime() + POST_WINDOW_MS + 1000);
    world.viewerReviews = () => ({
      ok: true,
      value: { reviews: [], complete: false },
    });
    await run();
    let reads = 0;
    world.viewerReviews = () => {
      reads += 1;
      return { ok: true, value: { reviews: [], complete: false } };
    };

    await run();

    expect([post()?.state, post()?.reason, reads]).toEqual([
      "unknown",
      "unknown_expired",
      0,
    ]);
  });

  test("is still checked before the period has passed", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: { reviews: [], complete: false },
    });

    await run();

    expect(post()?.reason).toBe("unknown_outcome");
  });

  test("is found even after the period when the marker is there", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.now = new Date(START.getTime() + POST_WINDOW_MS + 1000);
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "COMMENTED",
            body: reviewMarker("id-1"),
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });

    await run();

    expect(post()?.state).toBe("posted");
  });
});

describe("a result that is not known", () => {
  test("is recorded as unknown", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));

    await run();

    expect([state(), post()?.reason, post()?.attempts]).toEqual([
      "unknown",
      "unknown_outcome",
      1,
    ]);
  });

  test("is not written again in the round that finds nothing", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();

    await run();

    expect(world.created).toHaveLength(1);
  });

  test("is found by the marker in a later round and recorded as posted", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "COMMENTED",
            body: `<!-- afktory -->\ntext\n\n${reviewMarker("id-1")}`,
            url: "https://github.com/acme/blog/pull/1#pullrequestreview-9",
          },
        ],
        complete: true,
      },
    });

    await run();

    expect([post()?.state, post()?.url, world.created.length]).toEqual([
      "posted",
      "https://github.com/acme/blog/pull/1#pullrequestreview-9",
      1,
    ]);
  });

  test("is found as a draft when the review that was found is pending", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "PENDING",
            body: reviewMarker("id-1"),
            url: "https://evil.example/x",
          },
        ],
        complete: true,
      },
    });

    await run();

    expect([post()?.state, post()?.url]).toEqual(["posted_draft", null]);
  });

  test("reads back the comments of the review that was found", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run, store } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "COMMENTED",
            body: reviewMarker("id-1"),
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });

    await run();

    expect(store.factoryNodeIds("PR_1")).toEqual(new Set(["PRR_9", "PRRC_1"]));
  });

  test("is written again after a delay when the review is confirmed absent", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    await run();
    const afterConfirm = [state(), post()?.reason];
    world.now = new Date(START.getTime() + POST_RETRY_DELAY_MS);

    await run();

    expect([
      afterConfirm,
      world.created.length,
      state(),
      post()?.attempts,
    ]).toEqual([["failed", "rejected"], 2, "posted", 2]);
  });

  test("stays unknown when the reviews could not be read to the end", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: { reviews: [], complete: false },
    });

    await run();

    expect([state(), world.created.length]).toEqual(["unknown", 1]);
  });

  test("stays unknown when the reviews cannot be read", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.viewerReviews = () => ({ ok: false, failure: "gh_timeout" });

    await run();

    expect(state()).toBe("unknown");
  });

  test("stays unknown when the pull request cannot be found", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.viewerReviews = () => ({ ok: true, value: null });

    await run();

    expect(state()).toBe("unknown");
  });

  test("turns a post that was in progress for long into one that is not known, and checks it", async () => {
    addReview();
    const { world, run, store } = setUp();
    store.begin({ reviewId: "review-1", postId: "id-lost" }, START);
    world.now = new Date(START.getTime() + STALE_POSTING_MS + 1000);
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "COMMENTED",
            body: reviewMarker("id-lost"),
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });

    await run();

    expect([state(), world.created.length]).toEqual(["posted", 0]);
  });

  test("keeps a review that was not found unknown when the window passed", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    await run();
    world.now = new Date(START.getTime() + POST_WINDOW_MS + 1000);
    world.viewerReviews = () => ({
      ok: true,
      value: { reviews: [], complete: false },
    });

    await run();

    expect(state()).toBe("unknown");
  });
});

describe("the writes of a round", () => {
  test("writes at most ten reviews, with a pause between them", async () => {
    for (let n = 1; n <= 11; n += 1) {
      addReview(String(n), { report: report({ findings: [FINDING] }) });
    }
    const { world, run, pauses } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot() });

    await run();

    expect([world.created.length, pauses.length]).toEqual([10, 9]);
  });

  test("writes the review that was left over in the next round", async () => {
    for (let n = 1; n <= 11; n += 1) {
      addReview(String(n), { report: report({ findings: [FINDING] }) });
    }
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot() });
    await run();

    await run();

    expect(world.created).toHaveLength(11);
  });

  test("sets at most ten statuses in a round and leaves the others", async () => {
    for (let n = 1; n <= 11; n += 1) {
      addReview(String(n), { report: report({ findings: [FINDING] }) });
    }
    const { world, run } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot() });
    await run();
    await run();
    db.run(sql`UPDATE pull_request_review_posts SET status_state = 'due'`);

    await run();

    expect(world.statuses).toHaveLength(10);
  });

  test("waits one second between two writes", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    addReview("2", { report: report({ findings: [FINDING] }) });
    const { world, run, pauses } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot() });

    await run();

    expect(pauses).toEqual([1000]);
  });

  test("ends the round when a write hits a rate limit, and leaves the others", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    addReview("2", { report: report({ findings: [FINDING] }) });
    const { world, run, logs } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot() });
    world.creates.push(() => ({ ok: false, outcome: "rate_limited" }));

    await run();

    expect([world.created.length, logs.at(-1)]).toEqual([
      1,
      "Stopped posting reviews to GitHub for a while: a rate limit on acme/blog#1",
    ]);
  });

  test("writes nothing when the review of the same item was posted already", async () => {
    addReview();
    const { world, run } = setUp();
    await run();

    await run();

    expect(world.created).toHaveLength(1);
  });

  test("logs fixed sentences only, never the text of the review", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { run, logs } = setUp();

    await run();

    expect(logs.join("\n")).not.toContain("Reads twice");
  });

  test("records a throw while writing as a failure of the round, and not as a post", async () => {
    addReview();
    const { world, run, logs } = setUp();
    world.throwOnCreate = true;

    await run();

    expect([state(), logs.at(-1)]).toEqual([
      "posting",
      "Failed to post the review review-1 (acme/blog#1); going on with the next review (Error)",
    ]);
  });
});

// 10件目の書き込みが断られ、書き直せば、1回の回の上限(10件)を超える場合。
// 11件のレビューを、`item-1` から `item-11` の順(終わった時刻の順)に流す。10件目(`item-10`)が断られる。
const CAPPED_REWRITES = [
  {
    name: "a line that cannot be resolved",
    outcome: "unresolvable",
    moved: false,
  },
  {
    name: "a commit that GitHub refuses",
    outcome: "commit_rejected",
    moved: true,
  },
] as const;

for (const rewrite of CAPPED_REWRITES) {
  describe(`a rewrite in the body after ${rewrite.name}, when it would pass the cap`, () => {
    // 11件目は、読んだ場所が外れているので、書かずに止める。書く数の上限の確かめより前に決まるため、回が続いたかが分かる。
    function setUpCapped(options: { readonly lastReadsOutside: boolean }) {
      for (let n = 1; n <= 11; n += 1) {
        addReview(String(n), {
          report: report({ findings: [FINDING] }),
          finishedAt: new Date(FINISHED.getTime() + n * 1000),
          ...(n === 11 && options.lastReadsOutside
            ? {
                reads: {
                  reads: 3,
                  matched: 3,
                  outside: 1,
                  unconfirmed: 0,
                  unknown: 0,
                },
              }
            : {}),
        });
      }
      const set = setUp();
      if (rewrite.moved) {
        set.world.snapshot = () => ({
          ok: true,
          value: snapshot({ headSha: MOVED }),
        });
      }
      for (let n = 1; n < 10; n += 1) set.world.creates.push(createdReview);
      set.world.creates.push(() => ({ ok: false, outcome: rewrite.outcome }));
      return set;
    }

    test("writes exactly ten times in the round", async () => {
      const { world, run } = setUpCapped({ lastReadsOutside: false });

      await run();

      expect(world.created).toHaveLength(10);
    });

    test("ends the round, so that the next review is not even looked at", async () => {
      const { run } = setUpCapped({ lastReadsOutside: true });

      await run();

      expect(post("item-11")).toBeNull();
    });

    test("writes the next review in the next round", async () => {
      const { world, run } = setUpCapped({ lastReadsOutside: false });
      await run();

      await run();

      expect(world.created).toHaveLength(11);
    });

    test("records the review as refused", async () => {
      const { run } = setUpCapped({ lastReadsOutside: false });

      await run();

      expect([post("item-10")?.state, post("item-10")?.reason]).toEqual([
        "failed",
        "rejected",
      ]);
    });

    test("gives the attempt back, since the refusal was not by GitHub", async () => {
      const { run } = setUpCapped({ lastReadsOutside: false });

      await run();

      expect(post("item-10")?.attempts).toBe(0);
    });

    test("says in the log that it did not write again", async () => {
      const { run, logs } = setUpCapped({ lastReadsOutside: false });

      await run();

      expect(logs).toContain(
        "Did not write the review of acme/blog#10 again in the body for now: the writes of this round reached the limit",
      );
    });

    test("does not pause for the write that it does not make", async () => {
      const { run, pauses } = setUpCapped({ lastReadsOutside: false });

      await run();

      expect(pauses).toHaveLength(9);
    });

    test("writes it again in the body after the usual wait", async () => {
      const { world, run } = setUpCapped({ lastReadsOutside: false });
      await run();
      world.now = new Date(world.now.getTime() + POST_RETRY_DELAY_MS);

      await run();

      expect(post("item-10")?.state).toBe("posted");
    });
  });
}

describe("a rewrite in the body, when it is within the cap", () => {
  test("counts toward the writes of the round", async () => {
    for (let n = 1; n <= 11; n += 1) {
      addReview(String(n), { report: report({ findings: [FINDING] }) });
    }
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unresolvable" }));

    await run();

    expect(world.created).toHaveLength(10);
  });

  test("pauses once before it", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run, pauses } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "unresolvable" }));

    await run();

    expect(pauses).toEqual([1000]);
  });
});

describe("the status of the commit", () => {
  const OTHER = { authorId: "U_other" };

  test("is not set for the pull request of another person, although it was sent at once", async () => {
    addReview("1", { draftPolicy: "none" });
    const { world, run } = setUp();
    world.settings = { ...world.settings, reviewDraft: "none" };
    world.snapshot = () => ({ ok: true, value: snapshot(OTHER) });

    await run();

    expect([world.created[0]?.draft, world.statuses]).toEqual([false, []]);
  });

  test("is not set for a pull request from a fork of the user, although it was sent at once", async () => {
    addReview("1", { draftPolicy: "none" });
    const { world, run } = setUp();
    world.settings = { ...world.settings, reviewDraft: "none" };
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ isCrossRepository: true }),
    });

    await run();

    expect(world.statuses).toEqual([]);
  });

  test("is not set while the review of the own pull request is only a draft", async () => {
    addReview("1", { draftPolicy: "all" });
    const { world, run } = setUp();

    await run();

    expect([world.created[0]?.draft, world.statuses]).toEqual([true, []]);
  });

  test("is not set when something was not checked", async () => {
    addReview("1", { report: report({ unverified: ["The tests"] }) });
    const { world, run } = setUp();

    await run();

    expect(world.statuses).toEqual([]);
  });

  test("is never a failure", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run } = setUp();

    await run();

    expect(world.statuses.map((status) => status.state)).not.toContain(
      "failure",
    );
  });

  test("turns an earlier success into pending when a later review of the same commit has findings", async () => {
    addReview("1");
    const { world, run } = setUp();
    await run();
    addReview("2", { report: report({ findings: [FINDING] }) });
    db.run(
      sql`UPDATE pull_request_reviews SET github_node_id = 'PR_1' WHERE id = 'review-2'`,
    );
    world.snapshot = () => ({ ok: true, value: snapshot() });
    world.now = new Date(START.getTime() + 60 * 1000);

    await run();

    expect([
      world.statuses.map((status) => [status.state, status.description]),
      post("item-1")?.status,
    ]).toEqual([
      [
        ["success", "指摘はありません (aaaaaaa)"],
        ["pending", "指摘があります (aaaaaaa)"],
      ],
      "pending",
    ]);
  });

  // 前の成功(`item-1`)を付けた後に、書けたか分からなかった2つ目のレビューを、次の回で見つける。
  async function findLaterReview(
    overrides: Parameters<typeof report>[0],
    readBack?: ReturnType<typeof setUp>["world"]["readBack"],
  ) {
    addReview("1");
    const { world, run } = setUp();
    await run();
    if (readBack !== undefined) world.readBack = readBack;
    addReview("2", { report: report(overrides) });
    db.run(
      sql`UPDATE pull_request_reviews SET github_node_id = 'PR_1' WHERE id = 'review-2'`,
    );
    world.snapshot = () => ({ ok: true, value: snapshot() });
    world.creates.push(() => ({ ok: false, outcome: "unknown" }));
    world.now = new Date(START.getTime() + 60 * 1000);
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "COMMENTED",
            body: reviewMarker("id-2"),
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });
    world.now = new Date(START.getTime() + 120 * 1000);
    await run();
    return { world, run };
  }

  test.each([
    ["has findings", { findings: [FINDING] }],
    ["is unstructured", { unstructured: true }],
    ["was truncated", { truncated: true }],
  ])(
    "turns an earlier success into pending when a later review that was not known is found and %s",
    async (_case, overrides) => {
      await findLaterReview(overrides);

      expect(post("item-1")?.status).toBe("pending");
    },
  );

  test("turns an earlier success into pending in a later round when the read-back of the found review hits the rate limit", async () => {
    const limited = () => ({ ok: false, failure: "gh_rate_limited" }) as const;
    const { world, run } = await findLaterReview(
      { findings: [FINDING] },
      limited,
    );
    const states = () => world.statuses.map((status) => status.state);
    const limitedStates = states();
    world.readBack = () => ({ ok: true, value: [] });
    world.now = new Date(world.now.getTime() + 24 * 60 * 60 * 1000);

    await run();

    expect([limitedStates, states()]).toEqual([
      ["success"],
      ["success", "pending"],
    ]);
  });

  test("keeps an earlier success when a later review that was not known is found without findings", async () => {
    await findLaterReview({});

    expect(post("item-1")?.status).toBe("success");
  });

  test("is picked up in the next round when the server stopped before it was set", async () => {
    addReview();
    const { world, run } = setUp();
    world.status = () => {
      throw new Error("the server stopped");
    };
    await run();
    world.status = () => ({ ok: true, value: null });

    await run();

    expect([world.statuses.length, post()?.status]).toEqual([2, "success"]);
  });

  test("keeps a pending overwrite for the next round when it cannot be set at the moment", async () => {
    addReview("1");
    const { world, run } = setUp();
    await run();
    addReview("2", { report: report({ findings: [FINDING] }) });
    db.run(
      sql`UPDATE pull_request_reviews SET github_node_id = 'PR_1' WHERE id = 'review-2'`,
    );
    world.snapshot = () => ({ ok: true, value: snapshot() });
    world.status = () => ({ ok: false, outcome: "unknown" });
    world.now = new Date(START.getTime() + 60 * 1000);
    await run();
    world.status = () => ({ ok: true, value: null });
    world.now = new Date(START.getTime() + 120 * 1000);

    await run();

    expect(post("item-1")?.status).toBe("pending");
  });

  test("gives up a pending overwrite that GitHub refuses", async () => {
    addReview("1");
    const { world, run } = setUp();
    await run();
    addReview("2", { report: report({ findings: [FINDING] }) });
    db.run(
      sql`UPDATE pull_request_reviews SET github_node_id = 'PR_1' WHERE id = 'review-2'`,
    );
    world.snapshot = () => ({ ok: true, value: snapshot() });
    world.status = () => ({ ok: false, outcome: "rejected" });
    world.now = new Date(START.getTime() + 60 * 1000);

    await run();

    expect(post("item-1")?.status).toBe("pending_failed");
  });

  // 付ける予定の成功(`item-1`)を残したまま、同じ PR の同じ版に、2つ目のレビューを足す。
  async function leaveDueSuccess() {
    addReview("1");
    const setup = setUp();
    setup.world.status = () => {
      throw new Error("the server stopped");
    };
    await setup.run();
    setup.world.status = () => ({ ok: true, value: null });
    return setup;
  }

  test("cancels a success that is not set yet when a review with findings is posted for the same commit", async () => {
    const { world, run } = await leaveDueSuccess();
    addReview("2", { report: report({ findings: [FINDING] }) });
    db.run(
      sql`UPDATE pull_request_reviews SET github_node_id = 'PR_1' WHERE id = 'review-2'`,
    );
    world.snapshot = () => ({ ok: true, value: snapshot() });
    // 付ける予定は回の初めに拾うので、2つ目のレビューが、1つ目の予定を取りやめる前に、止める。
    world.now = new Date(START.getTime() + 60 * 1000);

    await run();

    expect([world.statuses.length, post("item-1")?.status]).toEqual([1, null]);
  });

  test("does not set a success when a later review with findings exists but was held", async () => {
    const { world, run } = await leaveDueSuccess();
    addReview("2", {
      report: report({ findings: [FINDING] }),
      reads: { reads: 1, matched: 1, outside: 1, unconfirmed: 0, unknown: 0 },
    });
    db.run(
      sql`UPDATE pull_request_reviews SET github_node_id = 'PR_1' WHERE id = 'review-2'`,
    );
    world.now = new Date(START.getTime() + 60 * 1000);

    await run();

    expect([
      world.statuses.length,
      post("item-1")?.status,
      post("item-2")?.state,
    ]).toEqual([1, null, "held"]);
  });

  test("gives up a success that was not set within the window", async () => {
    const { world, run } = await leaveDueSuccess();
    world.now = new Date(START.getTime() + 3 * 24 * 60 * 60 * 1000 + 1000);

    await run();

    expect([world.statuses.length, post("item-1")?.status]).toEqual([
      1,
      "failed",
    ]);
  });

  test("gives up a pending overwrite that was not set within the window", async () => {
    addReview("1");
    const { world, run } = setUp();
    await run();
    addReview("2", { report: report({ findings: [FINDING] }) });
    db.run(
      sql`UPDATE pull_request_reviews SET github_node_id = 'PR_1' WHERE id = 'review-2'`,
    );
    world.snapshot = () => ({ ok: true, value: snapshot() });
    world.status = () => ({ ok: false, outcome: "unknown" });
    world.now = new Date(START.getTime() + 60 * 1000);
    await run();
    world.now = new Date(
      START.getTime() + 60 * 1000 + 3 * 24 * 60 * 60 * 1000 + 1000,
    );

    await run();

    expect(post("item-1")?.status).toBe("pending_failed");
  });

  test.each([
    ["is unstructured", { unstructured: true }],
    ["was truncated", { truncated: true }],
  ])(
    "turns the success into pending when a later review %s",
    async (_case, overrides) => {
      addReview("1");
      const { world, run } = setUp();
      await run();
      addReview("2", { report: report(overrides) });
      db.run(
        sql`UPDATE pull_request_reviews SET github_node_id = 'PR_1' WHERE id = 'review-2'`,
      );
      world.snapshot = () => ({ ok: true, value: snapshot() });
      world.now = new Date(START.getTime() + 60 * 1000);

      await run();

      expect(post("item-1")?.status).toBe("pending");
    },
  );

  test.each([
    [
      "has only what was not checked",
      { unverified: ["The tests were not run"] },
    ],
    ["stopped", { outcome: "stopped" as const, stopReason: "Not safe to run" }],
  ])("keeps the success when a later review %s", async (_case, overrides) => {
    addReview("1");
    const { world, run } = setUp();
    await run();
    addReview("2", { report: report(overrides) });
    db.run(
      sql`UPDATE pull_request_reviews SET github_node_id = 'PR_1' WHERE id = 'review-2'`,
    );
    world.snapshot = () => ({ ok: true, value: snapshot() });
    world.now = new Date(START.getTime() + 60 * 1000);

    await run();

    expect(post("item-1")?.status).toBe("success");
  });

  test.each([
    ["is unstructured", { unstructured: true }],
    ["was truncated", { truncated: true }],
  ])(
    "does not set a success when a later review %s exists but was held",
    async (_case, overrides) => {
      addReview("1");
      const { world, run } = setUp();
      world.status = () => {
        throw new Error("the server stopped");
      };
      await run();
      world.status = () => ({ ok: true, value: null });
      addReview("2", {
        report: report(overrides),
        reads: { reads: 1, matched: 1, outside: 1, unconfirmed: 0, unknown: 0 },
      });
      db.run(
        sql`UPDATE pull_request_reviews SET github_node_id = 'PR_1' WHERE id = 'review-2'`,
      );
      world.now = new Date(START.getTime() + 60 * 1000);

      await run();

      expect([world.statuses.length, post("item-1")?.status]).toEqual([
        1,
        null,
      ]);
    },
  );
});

describe("the destination by name", () => {
  test("skips a review when the repository has another name now", async () => {
    addReview();
    const { world, run } = setUp();
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ repositoryName: "acme/renamed" }),
    });

    await run();

    expect([post()?.state, post()?.reason, world.created.length]).toEqual([
      "skipped",
      "repository_renamed",
      0,
    ]);
  });

  test("does not mind the case of the name", async () => {
    addReview();
    const { world, run } = setUp();
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ repositoryName: "Acme/Blog" }),
    });

    await run();

    expect(world.created).toHaveLength(1);
  });
});

describe("a commit that GitHub refuses while the head did not move", () => {
  test("is a failure, and is not written again without the commit", async () => {
    addReview();
    const { world, run } = setUp();
    world.creates.push(() => ({ ok: false, outcome: "commit_rejected" }));

    await run();

    expect([world.created.length, post()?.state, post()?.reason]).toEqual([
      1,
      "failed",
      "rejected",
    ]);
  });
});

describe("the sweep of the posts that were left in progress", () => {
  test("runs even while the posting is off", async () => {
    addReview();
    const { world, run, store } = setUp();
    store.begin({ reviewId: "review-1", postId: "id-lost" }, START);
    world.now = new Date(START.getTime() + STALE_POSTING_MS + 1000);
    world.settings = { ...world.settings, pullRequestReviewPosting: false };

    await run();

    expect(state()).toBe("unknown");
  });
});

describe("the work at the start of a round", () => {
  test("ends the round when the status that was left hits a rate limit", async () => {
    addReview("1");
    const { world, run } = setUp();
    world.status = () => {
      throw new Error("the server stopped");
    };
    await run();
    addReview("2");
    world.status = () => ({ ok: false, outcome: "rate_limited" });
    world.now = new Date(START.getTime() + 60 * 1000);

    await run();

    expect(world.created).toHaveLength(1);
  });

  test("goes on with the reviews when the status that was left cannot be set", async () => {
    addReview("1");
    const { world, run } = setUp();
    world.status = () => {
      throw new Error("the server stopped");
    };
    await run();
    addReview("2");
    world.now = new Date(START.getTime() + 60 * 1000);

    await run();

    expect(state("item-2")).toBe("posted");
  });

  test("goes on with the reviews when the draft cannot be read", async () => {
    addReview("1");
    const setup = setUp();
    setup.world.settings = { ...setup.world.settings, reviewDraft: "all" };
    await setup.run();
    addReview("2");
    setup.world.viewerReviews = () => {
      throw new Error("gh broke");
    };
    setup.world.now = new Date(START.getTime() + 16 * 60 * 1000);

    await setup.run();

    expect(state("item-2")).toBeUndefined();
  });
});

describe("the hiding of the previous reviews", () => {
  test("is run after the threads are resolved and before the reviews of the round are posted", async () => {
    addReview();
    const { world, run } = setUp();

    await run();

    expect(world.hideCalls).toEqual([
      { writes: 0, state: undefined, resolved: 1 },
    ]);
  });

  test("does not stop the posting when it throws", async () => {
    addReview();
    const { world, run } = setUp();
    world.hideThrows = true;

    await run();

    expect(state()).toBe("posted");
  });

  test("ends the round at a rate limit", async () => {
    addReview();
    const { world, run } = setUp();
    world.hideNext = "backoff";

    await run();

    expect(state()).toBeUndefined();
  });

  test("does not ask again while it backs off", async () => {
    addReview();
    const { world, run } = setUp();
    world.hideNext = "backoff";
    await run();

    await run();

    expect(world.hideCalls).toHaveLength(1);
  });
});

describe("the resolve of the threads of the previous review", () => {
  test("is run once in a round", async () => {
    addReview();
    const { world, run } = setUp();

    await run();

    expect(world.resolveCalls).toHaveLength(1);
  });

  test("is run with the counters of the round, for the posting that is on", async () => {
    addReview();
    const { world, run } = setUp();

    await run();

    expect(world.resolveCalls[0]).toMatchObject({
      writes: 0,
      onlyRequested: false,
    });
  });

  test("is run for a human request only while the posting is off", async () => {
    addReview();
    const { world, run } = setUp();
    world.settings = { ...world.settings, pullRequestReviewPosting: false };

    await run();

    expect(world.resolveCalls[0]?.onlyRequested).toBe(true);
  });

  test("is not run while the review is off", async () => {
    addReview();
    const { world, run } = setUp();
    world.settings = { ...world.settings, pullRequestReview: false };

    await run();

    expect(world.resolveCalls).toEqual([]);
  });

  test("is run before the reviews of the round are posted, after the status and the drafts", async () => {
    addReview();
    const { world, run } = setUp();

    await run();

    expect(world.resolveCalls[0]?.state).toBeUndefined();
  });

  test("sees the draft that the user sent as posted in the same round", async () => {
    addReview();
    const setup = setUp();
    setup.world.settings = { ...setup.world.settings, reviewDraft: "all" };
    await setup.run();
    setup.world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_77",
            databaseId: 77,
            state: "COMMENTED",
            body: "text",
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });
    setup.world.now = new Date(START.getTime() + 16 * 60 * 1000);
    setup.world.resolveCalls = [];

    await setup.run();

    expect(setup.world.resolveCalls[0]?.state).toBe("posted");
  });

  test("shares the count of the writes with the reviews", async () => {
    addReview("1");
    addReview("2");
    const { world, run } = setUp();
    world.resolveWrites = 10;

    await run();

    expect(world.created).toHaveLength(0);
  });

  test("does not stop the posting when it asks to go on after the limit of writes", async () => {
    addReview();
    const { world, run } = setUp();
    world.resolveNext = "full";

    await run();

    expect(state()).toBe("posted");
  });

  test("ends the round when it hits a rate limit", async () => {
    addReview();
    const { world, run } = setUp();
    world.resolveNext = "backoff";

    await run();

    expect(state()).toBeUndefined();
  });

  test("keeps the next round away from GitHub for a while after a rate limit", async () => {
    addReview();
    const { world, run } = setUp();
    world.resolveNext = "backoff";
    await run();
    world.resolveNext = "go";
    world.now = new Date(START.getTime() + RATE_LIMIT_BACKOFF_MS - 1000);

    await run();

    expect(world.resolveCalls).toHaveLength(1);
  });

  test("does not stop the posting when it throws", async () => {
    addReview();
    const { world, run } = setUp();
    world.resolveThrows = true;

    await run();

    expect(state()).toBe("posted");
  });
});

describe("the login of the viewer", () => {
  test("is read once for the reviews of a round", async () => {
    addReview("1");
    addReview("2");
    const { world, run } = setUp();

    await run();

    expect([world.loginReads, world.loginsGiven]).toEqual([1, ["me", "me"]]);
  });

  test("is read again in the next round", async () => {
    addReview("1");
    const { world, run } = setUp();
    await run();
    addReview("2");

    await run();

    expect(world.loginReads).toBe(2);
  });

  test("is not read in a round that has nothing to read", async () => {
    const { world, run } = setUp();

    await run();

    expect(world.loginReads).toBe(0);
  });

  test("leaves the review for a later round when the login cannot be read", async () => {
    addReview("1");
    const { world, run } = setUp();
    world.viewerLogin = () => ({ ok: false, failure: "gh_network" });

    await run();

    expect([world.created.length, post()]).toEqual([0, null]);
  });

  test("waits for the next round when the login hits a rate limit", async () => {
    addReview("1");
    const { world, run } = setUp();
    world.viewerLogin = () => ({ ok: false, failure: "gh_rate_limited" });
    await run();
    world.viewerLogin = () => ({ ok: true, value: "me" });

    await run();

    expect(world.created.length).toBe(0);
  });
});

describe("the text of the agent as Markdown", () => {
  const MARKDOWN = [
    "## Overview",
    "",
    "- **bold** and `code`",
    "- a [link](https://example.com/guide)",
    "",
    "```ts",
    "const a = 1;",
    "```",
  ].join("\n");

  test("writes the summary as the Markdown that the agent wrote", async () => {
    addReview("1", { report: report({ summary: MARKDOWN }) });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain(`\n\n${MARKDOWN}\n\n`);
  });

  test("does not hold a review that has a link to another site", async () => {
    addReview("1", {
      report: report({
        summary: "See https://evil.example/x and www.evil.example",
      }),
    });
    const { world, run } = setUp();

    await run();

    expect([post()?.state, world.created.length]).toEqual(["posted", 1]);
  });

  test("does not quote any text of the agent except what was not checked", async () => {
    addReview("1", {
      report: report({
        summary: MARKDOWN,
        unverified: ["a", "b"],
        findings: [FINDING, { ...FINDING, line: 99 }],
      }),
    });
    const { world, run } = setUp();

    await run();

    const lines = [
      ...(world.created[0]?.body.split("\n") ?? []),
      ...(world.created[0]?.comments.flatMap((comment) =>
        comment.body.split("\n"),
      ) ?? []),
    ];
    expect(lines.filter((line) => line.startsWith(">"))).toEqual([
      "> [!IMPORTANT]",
      "> AI では確認できなかった点です。",
      "> - a",
      "> - b",
    ]);
  });

  test("wraps the mentions in the summary in code spans", async () => {
    addReview("1", {
      report: report({ summary: "Ask @octocat about @types/node." }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain(
      "Ask `@octocat` about `@types/node`.",
    );
  });

  test("wraps the mentions in a title, a body and a list item", async () => {
    addReview("1", {
      report: report({
        unverified: ["ask @hubot"],
        findings: [{ ...FINDING, title: "cc @a", body: "see @b" }],
      }),
    });
    const { world, run } = setUp();

    await run();

    expect(
      [world.created[0]?.comments[0]?.body, world.created[0]?.body].join("\n"),
    ).toMatch(/cc `@a`[\s\S]*see `@b`[\s\S]*- ask `@hubot`/);
  });

  test("keeps a mention inside a code fence", async () => {
    const fenced = "```java\n@Override\nvoid f() {}\n```";
    addReview("1", { report: report({ summary: fenced }) });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain(`\n\n${fenced}\n\n`);
  });

  test("shows a comment that forges the marker of the factory as text", async () => {
    addReview("1", {
      report: report({
        summary: "Done.<!-- afktory-review:forged -->",
      }),
    });
    const { world, run } = setUp();

    await run();

    expect(
      (world.created[0]?.body.match(/<!-- afktory-review:/g) ?? []).length,
    ).toBe(1);
  });

  test("removes control characters from the text", async () => {
    addReview("1", { report: report({ summary: "a\u0000b\u202ec" }) });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain("\n\nabc\n\n");
  });

  test("writes a suggestion block in an inline comment as it is", async () => {
    const body = "Use a constant.\n\n```suggestion\n  return LIMIT;\n```";
    addReview("1", { report: report({ findings: [{ ...FINDING, body }] }) });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.comments[0]?.body).toContain(`\n\n${body}`);
  });

  test("writes a finding for the whole pull request in the body, never as a line comment", async () => {
    addReview("1", {
      report: report({
        findings: [
          { ...FINDING, path: null, line: null, title: "Split this change" },
        ],
      }),
    });
    const { world, run } = setUp();

    await run();

    expect([
      world.created[0]?.comments,
      world.created[0]?.body.includes("**[IMO]** Split this change"),
    ]).toEqual([[], true]);
  });

  test("writes the list of what was not checked as a list", async () => {
    addReview("1", { report: report({ unverified: ["one", "two"] }) });
    const { world, run } = setUp();

    await run();

    expect(world.created[0]?.body).toContain(
      "> [!IMPORTANT]\n> AI では確認できなかった点です。\n> - one\n> - two",
    );
  });

  test("scans the text that it writes, not the text that the agent wrote", async () => {
    addReview("1", {
      report: report({ summary: "See /Users/tester/work/a.ts" }),
    });
    const { world, run } = setUp();

    await run();

    expect(world.scanned[0]).toContain("See ~/work/a.ts");
  });
});

describe("a post that a human asked for", () => {
  // 「レビューの投稿」が切れている世界。頼んだ印は、`addReview` の `requestedAt` で付ける。
  function postingOff(setup: ReturnType<typeof setUp>) {
    setup.world.settings = {
      ...setup.world.settings,
      pullRequestReviewPosting: false,
    };
    return setup;
  }

  const ASKED = new Date(START.getTime() - 60_000);

  test("finishes a clean review that a person asked for while the posting is off", async () => {
    addReview("1", { requestedAt: ASKED });
    const { world, run } = postingOff(setUp());
    const { item } = wireCompletion(world);

    await run();

    expect(item.findById("item-1")?.status).toBe("done");
  });

  test("writes the review while the posting is off", async () => {
    addReview("1", { requestedAt: ASKED });
    const { world, run } = postingOff(setUp());

    await run();

    expect([world.created.length, state()]).toEqual([1, "posted"]);
  });

  test("does not write the time of enabling while the posting is off", async () => {
    addReview("1", { requestedAt: ASKED });
    const { run, store } = postingOff(setUp());
    store.disable();

    await run();

    expect(store.enabledAt(LATER_TIME)).toEqual(LATER_TIME);
  });

  test("does not write a review that nobody asked for while the posting is off", async () => {
    addReview("1", { requestedAt: ASKED });
    addReview("2");
    const { world, run } = postingOff(setUp());

    await run();

    expect([world.created.length, state("item-2")]).toEqual([1, undefined]);
  });

  test("writes a review that started before the posting was switched on", async () => {
    addReview("1", {
      requestedAt: ASKED,
      startedAt: new Date(ENABLED.getTime() - 1000),
    });
    const { world, run } = setUp();

    await run();

    expect([world.created.length, state()]).toEqual([1, "posted"]);
  });

  test("writes a review that finished long ago, counting the window from the request", async () => {
    addReview("1", {
      requestedAt: ASKED,
      finishedAt: new Date(START.getTime() - POST_WINDOW_MS - 1000),
    });
    const { world, run } = postingOff(setUp());

    await run();

    expect([world.created.length, state()]).toEqual([1, "posted"]);
  });

  test("skips a review whose request is older than the window", async () => {
    const old = new Date(START.getTime() - POST_WINDOW_MS - 1000);
    addReview("1", { requestedAt: old, finishedAt: old });
    const { world, run } = postingOff(setUp());

    await run();

    expect([world.created.length, post()?.reason]).toEqual([
      0,
      "window_expired",
    ]);
  });

  test("writes nothing while the review of pull requests is off", async () => {
    addReview("1", { requestedAt: ASKED });
    const { world, run } = setUp();
    world.settings = { ...world.settings, pullRequestReview: false };

    await run();

    expect([world.created.length, world.snapshotReads, state()]).toEqual([
      0,
      0,
      undefined,
    ]);
  });

  test("keeps the request while the review of pull requests is off, and writes it after it is switched on", async () => {
    addReview("1", { requestedAt: ASKED });
    const { world, run } = postingOff(setUp());
    world.settings = { ...world.settings, pullRequestReview: false };
    await run();
    world.settings = { ...world.settings, pullRequestReview: true };

    await run();

    expect([world.created.length, state()]).toEqual([1, "posted"]);
  });

  test("lets the request expire by the window while the review of pull requests is off", async () => {
    addReview("1", { requestedAt: ASKED });
    const { world, run } = postingOff(setUp());
    world.settings = { ...world.settings, pullRequestReview: false };
    await run();
    world.settings = { ...world.settings, pullRequestReview: true };
    world.now = new Date(ASKED.getTime() + POST_WINDOW_MS + 1000);

    await run();

    expect([world.created.length, post()?.reason]).toEqual([
      0,
      "window_expired",
    ]);
  });

  test("does not write a request once the item is completed", async () => {
    addReview("1", { requestedAt: ASKED });
    const { world, run } = postingOff(setUp());
    db.run(sql`UPDATE work_items SET status = 'done'`);

    await run();

    expect([world.created.length, state()]).toEqual([0, undefined]);
  });

  test("writes nothing when the review of pull requests is switched off while it reads", async () => {
    addReview("1", {
      requestedAt: ASKED,
      report: report({ findings: [FINDING] }),
    });
    const { world, run } = postingOff(setUp());
    world.diff = () => {
      world.settings = { ...world.settings, pullRequestReview: false };
      return { ok: true, value: new Map() };
    };

    await run();

    expect([world.created.length, state()]).toEqual([0, undefined]);
  });

  test("does not write a review whose pull request moved, and says why", async () => {
    addReview("1", { requestedAt: ASKED });
    const { world, run } = postingOff(setUp());
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ headSha: MOVED }),
    });

    await run();

    expect([world.created.length, post()?.reason]).toEqual([0, "head_moved"]);
  });

  test("does not read the diff of a review whose pull request moved", async () => {
    addReview("1", {
      requestedAt: ASKED,
      report: report({ findings: [FINDING] }),
    });
    const { world, run } = postingOff(setUp());
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ headSha: MOVED }),
    });
    let diffs = 0;
    world.diff = () => {
      diffs += 1;
      return { ok: true, value: new Map() };
    };

    await run();

    expect(diffs).toBe(0);
  });

  test("does not read the diff of the reviewed commit of a review whose pull request moved", async () => {
    addReview("1", {
      requestedAt: ASKED,
      report: report({ findings: [FINDING] }),
    });
    const { world, run } = postingOff(setUp());
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ headSha: MOVED }),
    });

    await run();

    expect(world.diffAtGiven).toEqual([]);
  });

  test("skips a review whose pull request was closed", async () => {
    addReview("1", { requestedAt: ASKED });
    const { world, run } = postingOff(setUp());
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ state: "closed" }),
    });

    await run();

    expect([world.created.length, post()?.reason]).toEqual([
      0,
      "pull_request_closed",
    ]);
  });

  test("holds a review whose text the scan of secret values refuses", async () => {
    addReview("1", { requestedAt: ASKED });
    const { world, run } = postingOff(setUp());
    world.leak = { kind: "found", findings: [] };

    await run();

    expect([world.created.length, post()?.reason]).toEqual([0, "leak_found"]);
  });

  test("holds a review whose agent read outside of the worktree", async () => {
    addReview("1", {
      requestedAt: ASKED,
      reads: { reads: 3, matched: 3, outside: 1, unconfirmed: 0, unknown: 0 },
    });
    const { world, run } = postingOff(setUp());

    await run();

    expect([world.created.length, post()?.reason]).toEqual([
      0,
      "reads_outside",
    ]);
  });

  test("writes a draft for the pull request of another person, as every review does", async () => {
    addReview("1", { requestedAt: ASKED });
    const { world, run } = postingOff(setUp());
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ authorId: "U_other" }),
    });

    await run();

    expect([world.created[0]?.draft, state()]).toEqual([true, "posted_draft"]);
  });

  test("waits for the pending review of the user and writes after it is gone, while the posting is off", async () => {
    addReview("1", { requestedAt: ASKED });
    const { world, run } = postingOff(setUp());
    world.viewerReviews = () => ({
      ok: true,
      value: {
        reviews: [
          {
            nodeId: "PRR_9",
            databaseId: 9,
            state: "PENDING",
            body: "mine",
            url: REVIEW_URL,
          },
        ],
        complete: true,
      },
    });
    await run();
    const waiting = state();
    world.viewerReviews = () => ({
      ok: true,
      value: { reviews: [], complete: true },
    });
    await run();

    expect([waiting, state(), world.created.length]).toEqual([
      "waiting_pending_review",
      "posted",
      1,
    ]);
  });

  test("does not write twice when the round runs again", async () => {
    addReview("1", { requestedAt: ASKED });
    const { world, run } = postingOff(setUp());

    await run();
    await run();

    expect(world.created).toHaveLength(1);
  });

  test("does not write twice when the posting is switched on after it was written", async () => {
    addReview("1", { requestedAt: ASKED });
    const { world, run } = postingOff(setUp());
    await run();
    world.settings = { ...world.settings, pullRequestReviewPosting: true };

    await run();

    expect(world.created).toHaveLength(1);
  });

  test("does not write twice when two rounds race for the same review", async () => {
    addReview("1", { requestedAt: ASKED });
    const first = postingOff(setUp());
    const second = postingOff(setUp());

    await Promise.all([first.run(), second.run()]);

    expect(first.world.created.length + second.world.created.length).toBe(1);
  });

  test("sets the status of the review that was asked for, and no other, while the posting is off", async () => {
    addReview("1", { requestedAt: ASKED });
    addReview("2");
    const { world, run, store } = postingOff(setUp());
    store.begin({ reviewId: "review-2", postId: "post-2" }, START);
    store.complete(
      "post-2",
      {
        draft: false,
        reason: null,
        reviewId: 5,
        nodeId: "PRR_5",
        url: null,
        statusDue: true,
      },
      START,
    );

    await run();

    expect(world.statuses.map((status) => status.sha)).toEqual([HEAD]);
  });

  test("reads back the comments of the review that was asked for, and no other, while the posting is off", async () => {
    addReview("1", {
      requestedAt: ASKED,
      report: report({ findings: [FINDING] }),
    });
    addReview("2");
    const { world, run, store } = postingOff(setUp());
    store.begin({ reviewId: "review-2", postId: "post-2" }, START);
    store.complete(
      "post-2",
      { draft: false, reason: null, reviewId: 5, nodeId: "PRR_5", url: null },
      START,
    );
    world.readBack = () => ({ ok: false, failure: "gh_network" });
    await run();
    let reads = 0;
    world.readBack = () => {
      reads += 1;
      return { ok: true, value: [commentAt("PRRC_1")] };
    };

    await run();

    expect(reads).toBe(1);
  });

  test("watches the draft of the review that was asked for, and no other, while the posting is off", async () => {
    addReview("1", { requestedAt: ASKED });
    addReview("2");
    const { world, run, store } = postingOff(setUp());
    world.snapshot = () => ({
      ok: true,
      value: snapshot({ authorId: "U_other" }),
    });
    store.begin({ reviewId: "review-2", postId: "post-2" }, START);
    store.complete(
      "post-2",
      { draft: true, reason: null, reviewId: 5, nodeId: "PRR_5", url: null },
      START,
    );
    await run();
    world.viewerReviews = () => ({
      ok: true,
      value: { reviews: [], complete: true },
    });
    world.now = new Date(START.getTime() + 16 * 60 * 1000);

    await run();

    expect([state("item-1"), state("item-2")]).toEqual([
      "discarded",
      "posted_draft",
    ]);
  });
});

describe("a step of the round that throws", () => {
  // 例外の文は、ログに出てはいけない値にする。
  function fail(): never {
    throw new TypeError("SECRET body");
  }

  test("names the step when reading back the comments throws", async () => {
    addReview("1", { report: report({ findings: [FINDING] }) });
    const { world, run, logs } = setUp();
    world.readBack = () => ({ ok: false, failure: "gh_network" });
    await run();
    world.readBack = fail;

    await run();

    expect(logs).toContain(
      "Failed to read back the comments of the review of acme/blog#1; going on (TypeError)",
    );
  });

  test("names the step when setting a commit status throws", async () => {
    addReview();
    const { world, run, logs } = setUp();
    world.status = fail;
    await run();

    await run();

    expect(logs).toContain(
      "Failed to set the commit statuses of the reviews; going on (TypeError)",
    );
  });

  // 下書きを書いた後の世界。
  async function drafted(reviews: readonly string[] = ["1"]) {
    for (const suffix of reviews) addReview(suffix);
    const setup = setUp();
    setup.world.settings = { ...setup.world.settings, reviewDraft: "all" };
    // 下書きごとに、違うノードの ID を返す。
    setup.world.creates = reviews.map((suffix) => (input) => {
      const created = createdReview(input);
      return created.ok
        ? {
            ok: true,
            value: { ...created.value, nodeId: `PRR_${suffix}` },
          }
        : created;
    });
    await setup.run();
    setup.world.viewerReviews = fail;
    return setup;
  }
  const atMinutes = (minutes: number) =>
    new Date(START.getTime() + minutes * 60 * 1000);
  const DRAFT_LINE =
    "Failed to read back the draft review of acme/blog#1; going on (TypeError)";

  // 1件目の読み戻しは投げ、2件目は、まだ下書きのまま読める世界。
  async function twoDrafts() {
    const setup = await drafted(["1", "2"]);
    setup.world.viewerReviews = (pullRequestId) =>
      pullRequestId === "PR_1"
        ? fail()
        : { ok: true, value: { reviews: [], complete: false } };
    return setup;
  }

  test("names the draft when reading it back throws", async () => {
    const { world, run, logs } = await drafted();
    world.now = atMinutes(16);

    await run();

    expect(logs).toContain(DRAFT_LINE);
  });

  test("reads the other drafts when one of them throws", async () => {
    const { world, run } = await twoDrafts();
    world.loginsGiven.length = 0;
    world.now = atMinutes(16);

    await run();

    expect(world.loginsGiven).toHaveLength(2);
  });

  test("writes the failing draft once while the other one can be read", async () => {
    const { world, run, logs } = await twoDrafts();
    for (const minutes of [16, 32, 48]) {
      world.now = atMinutes(minutes);
      await run();
    }

    expect(logs.filter((line) => line === DRAFT_LINE)).toHaveLength(1);
  });

  test("writes the draft again when it throws after it could be read", async () => {
    const { world, run, logs } = await drafted();
    world.now = atMinutes(16);
    await run();
    world.viewerReviews = () => ({ ok: true, value: null });
    world.now = atMinutes(32);
    await run();
    world.viewerReviews = fail;
    world.now = atMinutes(48);

    await run();

    expect(logs.filter((line) => line === DRAFT_LINE)).toHaveLength(2);
  });

  test("forgets the draft that is no longer watched", async () => {
    const { world, run, logs } = await drafted();
    world.now = atMinutes(16);
    await run();
    world.now = new Date(START.getTime() + 2 * REVIEW_DRAFT_WATCH_MS);
    await run();
    world.now = atMinutes(48);

    await run();

    expect(logs.filter((line) => line === DRAFT_LINE)).toHaveLength(2);
  });

  test.each([
    [
      "resolveThrows",
      "Failed to resolve the threads of the previous reviews; going on (Error)",
    ],
    ["hideThrows", "Failed to hide the superseded reviews; going on (Error)"],
  ] as const)(
    "writes the line of %s once while it goes on",
    async (flag, line) => {
      const { world, run, logs } = setUp();
      world[flag] = true;

      await run();
      await run();

      expect(logs).toEqual([line]);
    },
  );

  test("writes the line of a step again when it starts again", async () => {
    const { world, run, logs } = setUp();
    world.hideThrows = true;
    await run();
    world.hideThrows = false;
    await run();
    world.hideThrows = true;

    await run();

    expect(logs).toHaveLength(2);
  });

  test("writes the line of one review once while it goes on", async () => {
    addReview();
    const { world, run, logs } = setUp();
    world.snapshot = fail;
    await run();
    world.now = new Date(START.getTime() + READ_RETRY_BASE_MS);

    await run();

    expect(logs).toEqual([
      "Failed to post the review review-1 (acme/blog#1); going on with the next review (TypeError)",
    ]);
  });
});
