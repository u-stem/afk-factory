import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { carriedEntries } from "@/server/application/carried-entries";
import { createFindingFixHolds } from "@/server/application/finding-fix-holds";
import { createHandOffReviewFindings } from "@/server/application/hand-off-review-findings";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { PullRequestSnapshot } from "@/server/application/ports/github-review-pull-requests";
import type {
  ReviewHandoffStore,
  UndecidedRead,
} from "@/server/application/ports/review-handoff-store";
import { createResolveReviewOrigin } from "@/server/application/resolve-review-origin";
import type {
  RenderedReviewText,
  ReviewTextHold,
} from "@/server/application/review-text-gate";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteIssueIntakeStore } from "@/server/infrastructure/db/sqlite-issue-intake-store";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteReviewHandoffStore } from "@/server/infrastructure/db/sqlite-review-handoff-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const START = new Date("2026-12-11T09:00:00.000Z");
const FINISHED = new Date("2026-12-11T08:00:00.000Z");
const HEAD = "a".repeat(40);
const MOVED = "c".repeat(40);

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

function report(overrides: Partial<ReviewReport> = {}): ReviewReport {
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
    ...overrides,
  };
}

// ファクトリーが PR(番号 1)を作った、確認待ちのタスクと、その実行。PR を作った実行は、リポジトリの ID を持つ。
function addOrigin(
  options: {
    readonly repositoryId?: string | null;
    readonly pushedSha?: string | null;
  } = {},
) {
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
    repositoryId:
      options.repositoryId === undefined ? "R_1" : options.repositoryId,
    branch: "feature/origin",
    startedAt: new Date(FINISHED.getTime() - 3_600_000),
    extensionRepository: null,
    extensionSha: null,
  });
  runs.update("run-origin", {
    result: "succeeded",
    prNumber: 1,
    prUrl: "https://github.com/acme/blog/pull/1",
    pushedSha: options.pushedSha === undefined ? HEAD : options.pushedSha,
  });
}

// レビューのタスク(PR_1、番号 1)に、成功で終わった実行と、その記録を足す。タスクは確認待ち。
function addReview(
  options: {
    readonly report?: ReviewReport;
    readonly mode?: "executing" | "read_only";
    readonly postState?: string;
  } = {},
) {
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
    reviewReport: options.report ?? report(),
  });
  createSqlitePullRequestReviewStore(db).record({
    id: "review-record",
    pullRequestId: "PR_1",
    runId: "run-review",
    headSha: HEAD,
    viewerLogin: "me",
    configSha: "b".repeat(40),
    mode: options.mode ?? "executing",
    allowedMode: options.mode ?? "executing",
    trigger: "label",
    draftPolicy: "others",
    createdAt: FINISHED,
  });
  db.run(sql`UPDATE work_items SET status = 'reported' WHERE id = 'review'`);
  if (options.postState !== undefined) setPostState(options.postState);
}

// 投稿の記録の状態を、書くか書き換える。
function setPostState(state: string) {
  db.run(
    sql`INSERT INTO pull_request_review_posts (id, review_id, state, attempts, draft, comments_read, updated_at) VALUES ('post-1', 'review-record', ${state}, 1, 0, 1, ${START.getTime()}) ON CONFLICT (id) DO UPDATE SET state = ${state}`,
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

type World = {
  settings: FactorySettings;
  snapshot: () => GithubAnswer<PullRequestSnapshot | null>;
  /** PR を読む間に呼ぶ。待っている間に状況が変わったことを、まねる。 */
  duringRead: () => void;
  reads: number;
  logs: string[];
  errors: unknown[];
  /** 書かずに数えた例外。 */
  counted: unknown[];
  mayStart: number;
  ids: number;
  /** 投稿の関所の答え。通すなら undefined。 */
  hold: ReviewTextHold | undefined;
  /** 関所にかけた回数。 */
  gates: number;
  /** 関所にかけた、書き換える前の文。 */
  raws: (readonly string[] | undefined)[];
  /** 時計の今。 */
  now: Date;
};

// 関所の偽物に渡す、書く文。中身は見ない。
const RENDERED: RenderedReviewText = {
  summary: "",
  settled: true,
  stopReason: null,
  unverified: [],
  checked: [],
  findings: [],
};

// 保存先は、本物の SQLite を使う。GitHub と設定と時計だけを、偽物にする。
// 起こし直しをまねるため、流す関数は、呼ぶたびに作り直せる。
function setUp(
  overrides: {
    readonly findById?: () => undefined;
    /** タスクを、GitHub から読んだ後だけ、見えなくする。 */
    readonly goneAfterRead?: boolean;
    /** 判断の書き込みの答えを、偽物にする。 */
    readonly refuse?: ReviewHandoffStore["refuse"];
    /** 同じレビューを、実行の ID だけ変えて、2回並べる。1つ目で止まるかを確かめる。 */
    readonly twice?: boolean;
    /** 書き込みの答えを、偽物にする。 */
    readonly handOff?: ReviewHandoffStore["handOff"];
    /** 判断していない実行の読み出しを、偽物にする。 */
    readonly listUndecided?: ReviewHandoffStore["listUndecided"];
    /** 並んでいる指摘だけの依頼の読み出しを、偽物にする。 */
    readonly listQueuedFindingRequests?: ReviewHandoffStore["listQueuedFindingRequests"];
  } = {},
) {
  const world: World = {
    settings: {
      ...DEFAULT_FACTORY_SETTINGS,
      pullRequestReview: true,
      pullRequestReviewPosting: true,
    },
    snapshot: () => ({ ok: true, value: snapshot() }),
    duringRead: () => {},
    reads: 0,
    logs: [],
    errors: [],
    counted: [],
    mayStart: 0,
    ids: 0,
    hold: undefined,
    gates: 0,
    raws: [],
    now: START,
  };
  const items = createSqliteWorkItemRepository(db);
  const pullRequests = createSqlitePullRequestIntakeStore(db);
  const runs = createSqliteRunRepository(db);
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  const origins = createResolveReviewOrigin({
    repository: items,
    runs,
    pullRequests,
    issues: createSqliteIssueIntakeStore(db, () => {}),
    products,
  });
  const store = createSqliteReviewHandoffStore(db);
  const holds = createFindingFixHolds({
    clock: { now: () => world.now },
    maxAgeMs: 2 * 5 * 60 * 1000,
  });
  const listed: ReviewHandoffStore = {
    ...store,
    ...(overrides.handOff === undefined ? {} : { handOff: overrides.handOff }),
    ...(overrides.refuse === undefined ? {} : { refuse: overrides.refuse }),
    ...(overrides.twice === true
      ? {
          listUndecided: () =>
            store.listUndecided().flatMap((read): UndecidedRead[] =>
              read.kind === "candidate"
                ? [
                    read,
                    {
                      kind: "candidate",
                      candidate: {
                        ...read.candidate,
                        runId: `${read.candidate.runId}-twin`,
                      },
                    },
                  ]
                : [read],
            ),
        }
      : {}),
    ...(overrides.listUndecided === undefined
      ? {}
      : { listUndecided: overrides.listUndecided }),
    ...(overrides.listQueuedFindingRequests === undefined
      ? {}
      : {
          listQueuedFindingRequests: overrides.listQueuedFindingRequests,
        }),
  };
  const build = () =>
    createHandOffReviewFindings({
      settings: { get: () => world.settings },
      store: listed,
      workItems:
        overrides.findById !== undefined
          ? { findById: overrides.findById }
          : overrides.goneAfterRead === true
            ? {
                findById: (id) =>
                  world.reads > 0 ? undefined : items.findById(id),
              }
            : items,
      pullRequests,
      origins,
      runs,
      github: {
        readPullRequest: async () => {
          world.reads += 1;
          world.duringRead();
          return world.snapshot();
        },
      },
      textGate: {
        render: () => RENDERED,
        gate: async (_rendered, _memo, raw) => {
          world.gates += 1;
          world.raws.push(raw);
          return world.hold;
        },
      },
      holds,
      carried: (workItemId, originRunId) =>
        carriedEntries(
          {
            changeRequests: createSqliteChangeRequestRepository(db),
            runs,
            idGenerator: { generate: () => `carried-${(world.ids += 1)}` },
          },
          workItemId,
          originRunId,
        ),
      products,
      clock: { now: () => world.now },
      ids: {
        generate: () => {
          world.ids += 1;
          return `id-${world.ids}`;
        },
      },
      onMayStart: () => {
        world.mayStart += 1;
      },
      log: (message) => world.logs.push(message),
      onError: (error) => world.errors.push(error),
      countError: (error) => world.counted.push(error),
    });
  return { world, store, holds, round: build(), build };
}

function request() {
  return createSqliteChangeRequestRepository(db).findQueued("origin");
}

describe("handing off the findings of a review of a pull request that the factory made", () => {
  beforeEach(() => {
    addOrigin();
    addReview({ postState: "posted" });
  });

  test("puts one entry for each finding into a new request of the origin item", async () => {
    const { round } = setUp();

    await round();

    expect(
      request()?.entries.map((entry) => [
        entry.kind,
        entry.body,
        entry.finding?.title,
        entry.finding?.path,
        entry.finding?.reviewedHeadSha,
      ]),
    ).toEqual([
      [
        "review_finding",
        "The second read can be stale.",
        "Reads twice",
        "src/cache.ts",
        HEAD,
      ],
      ["review_finding", "Nothing covers the change.", "No test", null, HEAD],
    ]);
  });

  test("points the request at the run that created the pull request", async () => {
    const { round } = setUp();

    await round();

    expect(request()?.originRunId).toBe("run-origin");
  });

  test("records the decision and asks for a check of the start", async () => {
    const { world, store, round } = setUp();

    await round();

    expect([store.findByRunId("run-review")?.outcome, world.mayStart]).toEqual([
      "handed_off",
      1,
    ]);
  });

  test("logs the place and the count and no text of a finding", async () => {
    const { world, round } = setUp();

    await round();

    expect(world.logs).toEqual([
      "Handed off 2 finding(s) of the review of acme/blog#1 to a new change request",
    ]);
  });

  test("hands off once when the round runs again", async () => {
    const { world, round } = setUp();

    await round();
    await round();

    expect([
      request()?.entries.length,
      world.logs.filter((line) => line.startsWith("Handed off")).length,
    ]).toEqual([2, 1]);
  });

  test("hands off once when the server starts again between the rounds", async () => {
    const { build, world } = setUp();

    await build()();
    await build()();

    expect([request()?.entries.length, world.mayStart]).toEqual([2, 1]);
  });

  test("waits, and writes nothing, while the request that is waiting holds a typed entry", async () => {
    createSqliteChangeRequestRepository(db).add({
      id: "request-0",
      workItemId: "origin",
      originRunId: "run-origin",
      requestedAt: START,
      entries: [{ id: "typed", kind: "screen", body: "Fix it.", github: null }],
    });
    const { world, store, round } = setUp();

    await round();

    expect([
      request()?.entries.map((entry) => entry.kind),
      store.findByRunId("run-review"),
      world.mayStart,
    ]).toEqual([["screen"], undefined, 0]);
  });

  describe("after a fix run that failed with the comments of GitHub", () => {
    // 失敗した修正の実行と、それが始めた、GitHub のコメント1件の依頼。
    function addFailedCommentRequest(result = "failed") {
      db.run(
        sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd, paused_ms, origin_run_id, pr_number) VALUES ('run-fix', 'origin', 9, 'acme/blog', 'b', 'implementing', 0, ${result}, ${START.getTime() - 50_000}, 0, 0, 0, 'run-origin', 1)`,
      );
      createSqliteChangeRequestRepository(db).add({
        id: "request-0",
        workItemId: "origin",
        originRunId: "run-origin",
        requestedAt: START,
        entries: [
          {
            id: "comment-1",
            kind: "issue_comment",
            body: "Please rename it.",
            github: {
              nodeId: "IC_1",
              databaseId: 1,
              threadNodeId: null,
              path: null,
              line: null,
              originalLine: null,
              startLine: null,
              diffHunk: null,
              commitOid: null,
              outdated: false,
              inForeignThread: false,
              commentedAt: START,
            },
          },
        ],
      });
      db.run(sql`UPDATE change_requests SET run_id = 'run-fix'`);
    }

    test("puts the comments first in the request of the findings", async () => {
      addFailedCommentRequest();
      const { round } = setUp();

      await round();

      expect(request()?.entries.map((entry) => entry.kind)).toEqual([
        "issue_comment",
        "review_finding",
        "review_finding",
      ]);
    });

    test("carries the comments of a run that was canceled too", async () => {
      addFailedCommentRequest("canceled");
      const { round } = setUp();

      await round();

      expect(request()?.entries[0]?.body).toBe("Please rename it.");
    });

    test("carries nothing after a run that succeeded", async () => {
      addFailedCommentRequest("succeeded");
      const { round } = setUp();

      await round();

      expect(request()?.entries.map((entry) => entry.kind)).toEqual([
        "review_finding",
        "review_finding",
      ]);
    });
  });

  test("does nothing while the setting of the review is off", async () => {
    const { world, store, round } = setUp();
    world.settings = { ...world.settings, pullRequestReview: false };

    await round();

    expect([world.reads, store.findByRunId("run-review")]).toEqual([
      0,
      undefined,
    ]);
  });

  test("hands off when the post was skipped", async () => {
    setPostState("skipped");
    const { round } = setUp();

    await round();

    expect(request()?.entries).toHaveLength(2);
  });

  test("hands off without a post when the posting is off", async () => {
    db.run(sql`DELETE FROM pull_request_review_posts`);
    const { world, round } = setUp();
    world.settings = { ...world.settings, pullRequestReviewPosting: false };

    await round();

    expect(request()?.entries).toHaveLength(2);
  });

  test("runs the text gate for a review that was not posted, and hands off when it passes", async () => {
    setPostState("skipped");
    const { world, round } = setUp();

    await round();

    expect([world.gates, request()?.entries.length]).toEqual([1, 2]);
  });

  test("also runs the raw title and body that are handed off through the gate", async () => {
    setPostState("skipped");
    const { world, round } = setUp();

    await round();

    expect(world.raws).toEqual([
      [
        "Reads twice",
        "The second read can be stale.",
        "No test",
        "Nothing covers the change.",
      ],
    ]);
  });

  test("does not run the text gate for a review that was posted", async () => {
    const { world, round } = setUp();

    await round();

    expect(world.gates).toBe(0);
  });
});

describe("a review that the posting did not pass through the gate", () => {
  beforeEach(() => {
    addOrigin();
  });

  async function outcomeOf(
    state: string | undefined,
    hold: ReviewTextHold | undefined,
    posting = true,
  ) {
    addReview(state === undefined ? {} : { postState: state });
    const { world, store, round } = setUp();
    world.hold = hold;
    world.settings = { ...world.settings, pullRequestReviewPosting: posting };
    await round();
    return { world, outcome: store.findByRunId("run-review")?.outcome };
  }

  test("records a post that the gate held, without reading the pull request", async () => {
    const { world, outcome } = await outcomeOf("held", undefined);

    expect([outcome, world.reads, world.gates]).toEqual(["post_held", 0, 0]);
  });

  test.each(["mention_found", "local_path", "leak_found"] as const)(
    "records %s when the posting is off and the gate stops the text",
    async (hold) => {
      const { outcome } = await outcomeOf(undefined, hold, false);

      expect(outcome).toBe(hold);
    },
  );

  test("hands off when the posting is off and the gate passes the text", async () => {
    await outcomeOf(undefined, undefined, false);

    expect(request()?.entries).toHaveLength(2);
  });

  test("waits, and records nothing, when the secret scan could not finish", async () => {
    const { outcome } = await outcomeOf(undefined, "leak_scan_failed", false);

    expect([outcome, request()]).toEqual([undefined, undefined]);
  });

  test("tries the gate again in the next round after a scan that did not finish", async () => {
    addReview();
    const { world, round } = setUp();
    world.settings = { ...world.settings, pullRequestReviewPosting: false };
    world.hold = "leak_scan_failed";
    await round();
    world.hold = undefined;

    await round();

    expect(request()?.entries).toHaveLength(2);
  });

  test.each(["skipped", "failed"])(
    "runs the gate for a post that is %s",
    async (state) => {
      const { world } = await outcomeOf(state, "leak_found");

      expect(world.gates).toBe(1);
    },
  );

  test("does not read the pull request again once the gate stopped the text", async () => {
    const { world } = await outcomeOf("skipped", "local_path");

    expect(world.reads).toBe(1);
  });
});

describe("a review that a human asked to post", () => {
  beforeEach(() => {
    addOrigin();
  });

  // あとからの投稿を頼んだ印を付ける。
  function askForPost() {
    db.run(
      sql`UPDATE pull_request_reviews SET post_requested_at = ${START.getTime()} WHERE id = 'review-record'`,
    );
  }

  test("waits for the post while the posting is off, and reads nothing", async () => {
    addReview();
    askForPost();
    const { world, store, round } = setUp();
    world.settings = { ...world.settings, pullRequestReviewPosting: false };

    await round();

    expect([store.findByRunId("run-review"), world.reads, world.gates]).toEqual(
      [undefined, 0, 0],
    );
  });

  test("hands off the findings of the review after it was posted, while the posting is off", async () => {
    addReview({ postState: "posted" });
    askForPost();
    const { world, round } = setUp();
    world.settings = { ...world.settings, pullRequestReviewPosting: false };

    await round();

    expect(request()?.entries).toHaveLength(2);
  });

  test("does not run the gate again for a review that was posted", async () => {
    addReview({ postState: "posted" });
    askForPost();
    const { world, round } = setUp();
    world.settings = { ...world.settings, pullRequestReviewPosting: false };

    await round();

    expect(world.gates).toBe(0);
  });

  test("hands off the findings once, however often the round runs", async () => {
    addReview({ postState: "posted" });
    askForPost();
    const { world, round } = setUp();
    world.settings = { ...world.settings, pullRequestReviewPosting: false };
    await round();
    await round();

    expect(request()?.entries).toHaveLength(2);
  });
});

describe("the window after the review finished", () => {
  beforeEach(() => {
    addOrigin();
    addReview({ postState: "posted" });
  });

  test("hands off at the end of the window", async () => {
    const { world, round } = setUp();
    world.now = new Date(FINISHED.getTime() + POST_WINDOW_MS);

    await round();

    expect(request()?.entries).toHaveLength(2);
  });

  test("records the review that finished before the window", async () => {
    const { world, store, round } = setUp();
    world.now = new Date(FINISHED.getTime() + POST_WINDOW_MS + 1);

    await round();

    expect([store.findByRunId("run-review")?.outcome, world.reads]).toEqual([
      "window_expired",
      0,
    ]);
  });
});

describe("the origin item that is busy", () => {
  beforeEach(() => {
    addOrigin();
    addReview({ postState: "posted" });
  });

  test.each(["running", "paused", "awaiting_input"])(
    "waits while it is %s, and records nothing",
    async (status) => {
      db.run(sql`UPDATE work_items SET status = ${status} WHERE id = 'origin'`);
      const { world, store, round } = setUp();

      await round();

      expect([store.findByRunId("run-review"), world.reads]).toEqual([
        undefined,
        0,
      ]);
    },
  );

  test("hands off in a later round, once it is back in review", async () => {
    db.run(sql`UPDATE work_items SET status = 'running' WHERE id = 'origin'`);
    const { round } = setUp();
    await round();
    db.run(sql`UPDATE work_items SET status = 'in_review' WHERE id = 'origin'`);

    await round();

    expect(request()?.entries).toHaveLength(2);
  });

  test("records an item that ended", async () => {
    db.run(sql`UPDATE work_items SET status = 'canceled' WHERE id = 'origin'`);
    const { store, round } = setUp();

    await round();

    expect(store.findByRunId("run-review")?.outcome).toBe(
      "origin_not_in_review",
    );
  });

  // 「閉じて中止にする」は、並んでいる依頼を取り下げる。
  function closeAndCancel(): void {
    createSqliteWorkItemRepository(db).finish(
      "origin",
      "in_review",
      "canceled",
      {
        at: FINISHED,
        actor: "human",
        reason: "pr_closed",
        runId: "run-origin",
        run: { closeReason: "approach" },
        withdrawRequests: true,
      },
    );
  }

  test("records an origin item that was closed and canceled before the hand-off", async () => {
    closeAndCancel();
    const { store, round } = setUp();

    await round();

    expect([store.findByRunId("run-review")?.outcome, request()]).toEqual([
      "origin_not_in_review",
      undefined,
    ]);
  });

  test("does not read the pull request of a request that was withdrawn by close and cancel", async () => {
    const { world, round } = setUp();
    await round();
    const readsBefore = world.reads;
    closeAndCancel();

    await round();

    expect(world.reads).toBe(readsBefore);
  });
});

describe("the rows that cannot be read", () => {
  beforeEach(() => {
    addOrigin();
    addReview({ postState: "posted" });
  });

  test("hands the error of one row to the callback and goes on with the others", async () => {
    const real = createSqliteReviewHandoffStore(db);
    const { world, round } = setUp({
      listUndecided: () => [
        { kind: "invalid", runId: "bad", error: new Error("bad row") },
        ...real.listUndecided(),
      ],
    });

    await round();

    expect([world.errors.length, request()?.entries.length]).toEqual([1, 2]);
  });

  test("hands the error of the same row to the callback once, and only counts it in the later rounds", async () => {
    const error = new Error("bad row");
    const { world, round } = setUp({
      listUndecided: () => [{ kind: "invalid", runId: "bad", error }],
    });

    await round();
    await round();
    await round();

    expect([world.errors, world.counted]).toEqual([[error], [error, error]]);
  });

  test("hands the error of each row to the callback once", async () => {
    const { world, round } = setUp({
      listUndecided: () => [
        { kind: "invalid", runId: "bad-1", error: new Error("bad row") },
        { kind: "invalid", runId: "bad-2", error: new Error("bad row") },
      ],
    });

    await round();
    await round();

    expect(world.errors).toHaveLength(2);
  });

  test("hands the error of a row again once the server starts again", async () => {
    const { world, build } = setUp({
      listUndecided: () => [
        { kind: "invalid", runId: "bad", error: new Error("bad row") },
      ],
    });

    await build()();
    await build()();

    expect(world.errors).toHaveLength(2);
  });

  test("hands the error of the read itself to the callback", async () => {
    const { world, round } = setUp({
      listUndecided: () => {
        throw new Error("no table");
      },
    });

    await round();

    expect(world.errors).toHaveLength(1);
  });
});

describe("the label that cannot be tied to a person", () => {
  beforeEach(() => {
    addOrigin();
    addReview({ postState: "posted" });
  });

  test("waits, and records nothing, when the event of the label cannot be read", async () => {
    const { world, store, round } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ events: [] }) });

    await round();

    expect(store.findByRunId("run-review")).toBeUndefined();
  });

  test("hands off in a later round once the label can be verified", async () => {
    const { world, round } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ events: [] }) });
    await round();
    world.snapshot = () => ({ ok: true, value: snapshot() });

    await round();

    expect(request()?.entries).toHaveLength(2);
  });

  test("records the review when the window has passed while it waited", async () => {
    const { world, store, round } = setUp();
    world.snapshot = () => ({ ok: true, value: snapshot({ events: [] }) });
    await round();
    world.now = new Date(FINISHED.getTime() + POST_WINDOW_MS + 1);

    await round();

    expect(store.findByRunId("run-review")?.outcome).toBe("window_expired");
  });
});

describe("waiting for the post", () => {
  beforeEach(() => {
    addOrigin();
  });

  test.each(["posted_draft", "posting", "waiting_pending_review", "unknown"])(
    "waits while the post is %s, without reading the pull request",
    async (state) => {
      addReview({ postState: state });
      const { world, store, round } = setUp();

      await round();

      expect([world.reads, store.findByRunId("run-review")]).toEqual([
        0,
        undefined,
      ]);
    },
  );

  test("waits while the post is not written and the posting is on", async () => {
    addReview();
    const { world, round } = setUp();

    await round();

    expect(world.reads).toBe(0);
  });

  test("hands off after the draft is sent", async () => {
    addReview({ postState: "posted_draft" });
    const { round } = setUp();
    await round();

    setPostState("posted");
    await round();

    expect(request()?.entries).toHaveLength(2);
  });

  test("records that it did not hand off when the person threw the draft away", async () => {
    addReview({ postState: "discarded" });
    const { store, round } = setUp();

    await round();

    expect(store.findByRunId("run-review")?.outcome).toBe("post_discarded");
  });
});

describe("the reasons that nothing is handed off", () => {
  async function outcomeOf(
    prepare: (world: World) => void = () => {},
  ): Promise<string | undefined> {
    const { world, store, round } = setUp();
    prepare(world);
    await round();
    return store.findByRunId("run-review")?.outcome;
  }

  beforeEach(() => {
    addOrigin();
    addReview({ postState: "posted" });
  });

  test("records a report without findings", async () => {
    db.run(
      sql`UPDATE runs SET review_report = ${JSON.stringify(report({ findings: [] }))} WHERE id = 'run-review'`,
    );

    expect(await outcomeOf()).toBe("no_findings");
  });

  test("records a report that cannot be read", async () => {
    db.run(sql`UPDATE runs SET review_report = '{' WHERE id = 'run-review'`);

    expect(await outcomeOf()).toBe("incomplete_report");
  });

  test("records a review that stopped without running the code and left no finding", async () => {
    db.run(
      sql`UPDATE runs SET review_report = ${JSON.stringify(report({ outcome: "stopped", stopReason: "x", findings: [] }))} WHERE id = 'run-review'`,
    );

    expect(await outcomeOf()).toBe("incomplete_report");
  });

  test("hands off the findings of a review that stopped without running the code", async () => {
    db.run(
      sql`UPDATE runs SET review_report = ${JSON.stringify(report({ outcome: "stopped", stopReason: "x", executed: false }))} WHERE id = 'run-review'`,
    );
    const { store, round } = setUp();

    await round();

    expect({
      outcome: store.findByRunId("run-review")?.outcome,
      findingCount: store.findByRunId("run-review")?.findingCount,
      entries: request()?.entries.map((entry) => [
        entry.kind,
        entry.finding?.title,
        entry.finding?.reviewedHeadSha,
      ]),
    }).toEqual({
      outcome: "handed_off",
      findingCount: 2,
      entries: [
        ["review_finding", "Reads twice", HEAD],
        ["review_finding", "No test", HEAD],
      ],
    });
  });

  test("records the switch that is off, without reading the pull request", async () => {
    const outcome = await outcomeOf((world) => {
      world.settings = { ...world.settings, reviewFindingFix: false };
    });

    expect(outcome).toBe("setting_off");
  });

  test("records a review that was completed", async () => {
    db.run(sql`UPDATE work_items SET status = 'done' WHERE id = 'review'`);

    expect(await outcomeOf()).toBe("review_closed");
  });

  test("records a pull request that the factory did not make", async () => {
    db.run(sql`UPDATE runs SET pr_number = 2 WHERE id = 'run-origin'`);

    expect(await outcomeOf()).toBe("not_factory_pull_request");
  });

  test("records a pull request of another repository by the ID of the run", async () => {
    db.run(sql`UPDATE runs SET repository_id = 'R_2' WHERE id = 'run-origin'`);

    expect(await outcomeOf()).toBe("not_factory_pull_request");
  });

  test("records a repository that cannot be told by the ID", async () => {
    db.run(sql`UPDATE runs SET repository_id = NULL WHERE id = 'run-origin'`);
    db.run(sql`UPDATE repositories SET github_id = NULL`);

    expect(await outcomeOf()).toBe("origin_unverified");
  });

  test("trusts the registered ID of the product when the run has none", async () => {
    db.run(sql`UPDATE runs SET repository_id = NULL WHERE id = 'run-origin'`);

    expect(await outcomeOf()).toBe("handed_off");
  });

  test("records a pull request that is not the current one of the item", async () => {
    createSqliteRunRepository(db).add({
      id: "run-origin-2",
      workItemId: "origin",
      attempt: 2,
      repository: "acme/blog",
      repositoryId: "R_1",
      branch: "feature/origin-2",
      startedAt: START,
      extensionRepository: null,
      extensionSha: null,
    });
    createSqliteRunRepository(db).update("run-origin-2", {
      prNumber: 9,
      prUrl: "https://github.com/acme/blog/pull/9",
    });

    expect(await outcomeOf()).toBe("not_current_pull_request");
  });

  test("records a review of a pull request that may only be read", async () => {
    db.run(
      sql`UPDATE pull_request_reviews SET mode = 'read_only', allowed_mode = 'read_only' WHERE id = 'review-record'`,
    );

    expect(await outcomeOf()).toBe("read_only_review");
  });

  test("hands off the findings of a review that only read because of its model", async () => {
    db.run(
      sql`UPDATE pull_request_reviews SET mode = 'read_only' WHERE id = 'review-record'`,
    );

    expect(await outcomeOf()).toBe("handed_off");
  });

  test.each(["done", "canceled", "failed"])(
    "records an origin item that is %s",
    async (status) => {
      db.run(sql`UPDATE work_items SET status = ${status} WHERE id = 'origin'`);

      expect(await outcomeOf()).toBe("origin_not_in_review");
    },
  );

  test("records a push of the factory after the reviewed head, without reading the pull request", async () => {
    db.run(sql`UPDATE runs SET pushed_sha = ${MOVED} WHERE id = 'run-origin'`);
    const { world, store, round } = setUp();

    await round();

    expect([store.findByRunId("run-review")?.outcome, world.reads]).toEqual([
      "head_moved",
      0,
    ]);
  });

  test("records an origin run that has no record of a push", async () => {
    db.run(sql`UPDATE runs SET pushed_sha = NULL WHERE id = 'run-origin'`);

    expect(await outcomeOf()).toBe("head_unknown");
  });

  // 前のレビューを、指摘を渡した判断つきで足す。今の実行(`run-review`)が、タスクの最新の実行のままであるよう、今の実行の始めた時刻を、後ろにする。
  // 今のレビューのきっかけは、`current`(省くと、修正の後の再レビュー)である。
  function addHandedOffReviews(
    triggers: readonly string[],
    current = "fix",
  ): void {
    for (const [index, trigger] of triggers.entries()) {
      const id = `earlier-${index}`;
      db.run(
        sql`INSERT INTO runs (id, work_item_id, attempt, repository, branch, phase, fix_count, result, started_at, active_ms, cost_usd, paused_ms) VALUES (${id}, 'review', ${index + 10}, 'acme/blog', 'b', 'reporting', 0, 'succeeded', ${START.getTime() - 100_000 + index}, 0, 0, 0)`,
      );
      db.run(
        sql`INSERT INTO pull_request_reviews (id, run_id, github_node_id, head_sha, viewer_login, config_sha, mode, trigger, draft_policy, executed, created_at) VALUES (${`rec-${id}`}, ${id}, 'PR_1', ${HEAD}, 'me', ${HEAD}, 'executing', ${trigger}, 'others', 0, ${FINISHED.getTime() - 1000 * (3 - index) - 5000})`,
      );
      db.run(
        sql`INSERT INTO review_handoffs (run_id, outcome, finding_count, decided_at) VALUES (${id}, 'handed_off', 1, 1)`,
      );
    }
    db.run(
      sql`UPDATE runs SET started_at = ${START.getTime()}, attempt = 20 WHERE id = 'run-review'`,
    );
    // 利用者が付けたラベルのレビューは、数え直すので、今のレビューは、ラベルのレビューにしない。
    db.run(
      sql`UPDATE pull_request_reviews SET trigger = ${current} WHERE id = 'review-record'`,
    );
  }

  // 指摘が `must` 1件だけの報告にする。
  function reportWithMust(): void {
    const withMust = report({
      findings: [
        {
          path: "src/cache.ts",
          line: 12,
          label: "must",
          depth: null,
          aspect: null,
          title: "Reads twice",
          body: "The second read can be stale.",
          checked: [],
        },
      ],
    });
    db.run(
      sql`UPDATE runs SET review_report = ${JSON.stringify(withMust)} WHERE id = 'run-review'`,
    );
  }

  test.each([
    ["replies", ["label", "reply", "reply"], "reply"],
    ["re-reviews after a fix", ["label", "fix", "fix"], "fix"],
  ])(
    "records the limit of the rounds of %s",
    async (_name, triggers, current) => {
      addHandedOffReviews(triggers, current);
      reportWithMust();

      expect(await outcomeOf()).toBe("limit_reached");
    },
  );

  test.each([
    ["at a limit that was lowered", ["label"], 1, "limit_reached"],
    ["under a raised limit", ["label", "fix", "fix"], 4, "handed_off"],
  ] as const)(
    "follows the limit of the fixes of the settings (%s)",
    async (_name, triggers, findingFixLimit, outcome) => {
      addHandedOffReviews(triggers, "fix");
      reportWithMust();
      const { world, store, round } = setUp();
      world.settings = { ...world.settings, findingFixLimit };

      await round();

      expect(store.findByRunId("run-review")?.outcome).toBe(outcome);
    },
  );

  test("records minor findings of a re-review that a reply started, after two rounds were handed off", async () => {
    addHandedOffReviews(["label", "fix"], "reply");

    expect(await outcomeOf()).toBe("minor_only");
  });

  test("records minor findings of a re-review after a fix, without reading the pull request", async () => {
    addHandedOffReviews(["label", "fix"]);
    const { world, store, round } = setUp();

    await round();

    expect([store.findByRunId("run-review")?.outcome, world.reads]).toEqual([
      "minor_only",
      0,
    ]);
  });

  test("records minor findings, not the limit, when both apply", async () => {
    addHandedOffReviews(["label", "fix", "fix"]);

    expect(await outcomeOf()).toBe("minor_only");
  });

  test("hands off minor findings of a review that a person asked for by labeling again", async () => {
    addHandedOffReviews(["label"]);
    db.run(
      sql`UPDATE pull_request_reviews SET trigger = 'relabel' WHERE id = 'review-record'`,
    );

    expect(await outcomeOf()).toBe("handed_off");
  });

  test.each([
    ["a fix", "fix"],
    ["a reply", "reply"],
  ])(
    "hands off minor findings of a re-review that %s started after one round was handed off",
    async (_name, current) => {
      addHandedOffReviews(["label"], current);

      expect(await outcomeOf()).toBe("handed_off");
    },
  );

  test("hands off minor findings of a re-review after one round was handed off since a person labeled again", async () => {
    addHandedOffReviews(["label", "fix", "relabel"]);

    expect(await outcomeOf()).toBe("handed_off");
  });

  // 渡さずに終わった再レビューは、渡した回数を増やさない。回数が1のままなら、次の再レビューも NITS と IMO を渡す。
  test("hands off minor findings of a re-review after a re-review that was not handed off because it had only questions", async () => {
    addHandedOffReviews(["label", "fix"]);
    db.run(
      sql`UPDATE review_handoffs SET outcome = 'questions_only' WHERE run_id = 'earlier-1'`,
    );

    expect(await outcomeOf()).toBe("handed_off");
  });

  test("records a re-review that has only questions after one round was handed off", async () => {
    addHandedOffReviews(["label"]);
    const questions = report({
      findings: [
        {
          path: "src/cache.ts",
          line: 12,
          label: "q",
          depth: null,
          aspect: null,
          title: "Why twice?",
          body: "Is the second read needed?",
          checked: [],
        },
      ],
    });
    db.run(
      sql`UPDATE runs SET review_report = ${JSON.stringify(questions)} WHERE id = 'run-review'`,
    );

    expect(await outcomeOf()).toBe("questions_only");
  });

  test("hands off a re-review that has a must", async () => {
    addHandedOffReviews(["label"]);
    reportWithMust();

    expect(await outcomeOf()).toBe("handed_off");
  });
});

describe("reading the pull request again", () => {
  beforeEach(() => {
    addOrigin();
    addReview({ postState: "posted" });
  });

  async function outcomeOf(
    prepare: (world: World) => void,
  ): Promise<string | undefined> {
    const { world, store, round } = setUp();
    prepare(world);
    await round();
    return store.findByRunId("run-review")?.outcome;
  }

  test.each(["closed", "merged"] as const)(
    "records a pull request that is %s",
    async (state) => {
      expect(
        await outcomeOf((world) => {
          world.snapshot = () => ({
            ok: true,
            value: snapshot({ state }),
          });
        }),
      ).toBe("pull_request_closed");
    },
  );

  test("records a pull request that cannot be found", async () => {
    expect(
      await outcomeOf((world) => {
        world.snapshot = () => ({ ok: true, value: null });
      }),
    ).toBe("pull_request_unreadable");
  });

  test("records the label that was taken off", async () => {
    expect(
      await outcomeOf((world) => {
        world.snapshot = () => ({
          ok: true,
          value: snapshot({ labels: [] }),
        });
      }),
    ).toBe("label_missing");
  });

  test("records a label that the user did not put on", async () => {
    expect(
      await outcomeOf((world) => {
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
      }),
    ).toBe("label_not_yours");
  });

  test("records a label when the product is gone", async () => {
    db.run(sql`UPDATE products SET deleted_at = 1`);

    expect(await outcomeOf(() => {})).toBe("label_missing");
  });

  test("records a head that moved after the review", async () => {
    expect(
      await outcomeOf((world) => {
        world.snapshot = () => ({
          ok: true,
          value: snapshot({ headSha: MOVED }),
        });
      }),
    ).toBe("head_moved");
  });

  test("tries again in the next round when it cannot read the pull request", async () => {
    const { world, store, round } = setUp();
    world.snapshot = () => ({ ok: false, failure: "gh_network" });

    await round();

    expect([store.findByRunId("run-review"), world.logs]).toEqual([
      undefined,
      [
        "Could not read the pull request acme/blog#1 to hand off the findings (gh_network)",
      ],
    ]);
  });

  test("hands off in the next round after a failed read", async () => {
    const { world, round } = setUp();
    world.snapshot = () => ({ ok: false, failure: "gh_network" });
    await round();
    world.snapshot = () => ({ ok: true, value: snapshot() });

    await round();

    expect(request()?.entries).toHaveLength(2);
  });

  test("stops reading when the limit of the calls is reached", async () => {
    const { world, round } = setUp({ twice: true });
    world.snapshot = () => ({ ok: false, failure: "gh_rate_limited" });

    await round();

    expect(world.reads).toBe(1);
  });

  test("goes on to the next review when a read fails for another reason", async () => {
    const { world, round } = setUp({ twice: true });
    world.snapshot = () => ({ ok: false, failure: "gh_network" });

    await round();

    expect(world.reads).toBe(2);
  });

  test("writes and logs nothing when the store says it was handed off already", async () => {
    const { world, round } = setUp({ handOff: () => ({ kind: "already" }) });

    await round();

    expect(world.logs).toEqual([]);
  });

  test("logs the findings that were added to the request of findings that was waiting", async () => {
    const { world, round } = setUp({ handOff: () => ({ kind: "appended" }) });

    await round();

    expect(world.logs).toEqual([
      "Handed off 2 finding(s) of the review of acme/blog#1 to the change request that was waiting",
    ]);
  });

  test("does not ask for a check of the start when the findings were added to a request that was waiting", async () => {
    const { world, round } = setUp({ handOff: () => ({ kind: "appended" }) });

    await round();

    expect(world.mayStart).toBe(0);
  });

  test("logs the findings that took the place of an automatic conflict resolution, and asks for a check of the start", async () => {
    const { world, round } = setUp({ handOff: () => ({ kind: "replaced" }) });

    await round();

    expect([world.logs, world.mayStart]).toEqual([
      [
        "Handed off 2 finding(s) of the review of acme/blog#1 in place of the automatic conflict resolution that was waiting",
      ],
      1,
    ]);
  });

  test("logs the reason when the write refuses", async () => {
    const { world, round } = setUp({
      handOff: () => ({ kind: "refused", reason: "head_moved" }),
    });

    await round();

    expect(world.logs).toEqual([
      "Did not hand off the findings of the review of acme/blog#1: head_moved",
    ]);
  });

  test("writes and logs nothing when the write says to wait", async () => {
    const { world, round } = setUp({ handOff: () => ({ kind: "waiting" }) });

    await round();

    expect(world.logs).toEqual([]);
  });

  test("does nothing when the setting of the review is turned off during the read", async () => {
    const { world, store, round } = setUp();
    world.duringRead = () => {
      world.settings = { ...world.settings, pullRequestReview: false };
    };

    await round();

    expect(store.findByRunId("run-review")).toBeUndefined();
  });

  test("records the origin item that ended during the read", async () => {
    expect(
      await outcomeOf((world) => {
        world.duringRead = () => {
          db.run(
            sql`UPDATE work_items SET status = 'canceled' WHERE id = 'origin'`,
          );
        };
      }),
    ).toBe("origin_not_in_review");
  });

  test("waits when the origin item went back to work during the read", async () => {
    expect(
      await outcomeOf((world) => {
        world.duringRead = () => {
          db.run(
            sql`UPDATE work_items SET status = 'running' WHERE id = 'origin'`,
          );
        };
      }),
    ).toBeUndefined();
  });

  test("waits when the post went back to a draft during the read", async () => {
    const { world, store, round } = setUp();
    world.duringRead = () => setPostState("posted_draft");

    await round();

    expect(store.findByRunId("run-review")).toBeUndefined();
  });

  test("writes nothing when someone else decided during the read", async () => {
    const { world, store, round } = setUp();
    world.duringRead = () => {
      store.refuse("run-review", "setting_off", 2, START);
    };

    await round();

    expect([request(), world.logs]).toEqual([undefined, []]);
  });

  test("waits, and records nothing, when the waiting request has no room", async () => {
    createSqliteChangeRequestRepository(db).add({
      id: "request-0",
      workItemId: "origin",
      originRunId: "run-origin",
      requestedAt: START,
      entries: Array.from({ length: 49 }, (_, index) => ({
        id: `typed-${index}`,
        kind: "screen" as const,
        body: "Fix it.",
        github: null,
      })),
    });
    const { store, world, round } = setUp();

    await round();

    expect([store.findByRunId("run-review"), world.logs]).toEqual([
      undefined,
      [],
    ]);
  });

  test("does not decide for an item that is gone", async () => {
    const { world, store, round } = setUp({ findById: () => undefined });

    await round();

    expect([world.reads, store.findByRunId("run-review")]).toEqual([
      0,
      undefined,
    ]);
  });

  test("records nothing when the item is gone after the read", async () => {
    const { store, round } = setUp({ goneAfterRead: true });

    await round();

    expect([store.findByRunId("run-review"), request()]).toEqual([
      undefined,
      undefined,
    ]);
  });

  test("does not log a refusal that the store did not write", async () => {
    const { world, round } = setUp({ refuse: () => false });
    world.snapshot = () => ({ ok: true, value: snapshot({ state: "closed" }) });

    await round();

    expect(world.logs).toEqual([]);
  });

  test("hands the error of a review to the callback and goes on to the next", async () => {
    const { world, round } = setUp({ twice: true });
    world.snapshot = () => {
      throw new Error("boom");
    };

    await round();

    expect([world.errors.length, world.reads]).toEqual([2, 2]);
  });
});

describe("the label of a request of findings that is waiting", () => {
  beforeEach(() => {
    addOrigin();
    addReview({ postState: "posted" });
  });

  // 渡した後の、並んでいる依頼の ID。
  function waitingId(): string {
    const id = request()?.id;
    if (id === undefined) throw new Error("no request is waiting");
    return id;
  }

  test("records that the label is still there, in the round that handed the findings off", async () => {
    const { holds, round } = setUp();

    await round();

    expect(holds.labelOf(waitingId())).toBe("present");
  });

  test("records that the label is gone once it was taken off", async () => {
    const { world, holds, round } = setUp();
    await round();
    world.snapshot = () => ({ ok: true, value: snapshot({ labels: [] }) });

    await round();

    expect(holds.labelOf(waitingId())).toBe("gone");
  });

  test("records that the label is back once it was put on again", async () => {
    const { world, holds, round } = setUp();
    await round();
    world.snapshot = () => ({ ok: true, value: snapshot({ labels: [] }) });
    await round();
    world.snapshot = () => ({ ok: true, value: snapshot() });

    await round();

    expect(holds.labelOf(waitingId())).toBe("present");
  });

  test.each(["closed", "merged"] as const)(
    "records that the label is gone for a pull request that is %s",
    async (state) => {
      const { world, holds, round } = setUp();
      await round();
      world.snapshot = () => ({ ok: true, value: snapshot({ state }) });

      await round();

      expect(holds.labelOf(waitingId())).toBe("gone");
    },
  );

  test("records that the label is gone for a pull request that cannot be found", async () => {
    const { world, holds, round } = setUp();
    await round();
    world.snapshot = () => ({ ok: true, value: null });

    await round();

    expect(holds.labelOf(waitingId())).toBe("gone");
  });

  test("records that the label is gone when it cannot be tied to the user", async () => {
    const { world, holds, round } = setUp();
    await round();
    world.snapshot = () => ({ ok: true, value: snapshot({ events: [] }) });

    await round();

    expect(holds.labelOf(waitingId())).toBe("gone");
  });

  test("records that the label is gone when the product of the review is gone", async () => {
    const { holds, round } = setUp();
    await round();
    db.run(sql`UPDATE products SET deleted_at = 1`);

    await round();

    expect(holds.labelOf(waitingId())).toBe("gone");
  });

  test("keeps the last answer when the pull request cannot be read", async () => {
    const { world, holds, round } = setUp();
    await round();
    world.snapshot = () => ({ ok: false, failure: "gh_network" });

    await round();

    expect(holds.labelOf(waitingId())).toBe("present");
  });

  // 見張りの回の2回分(10分)を過ぎるまで進める。
  const TWO_ROUNDS_MS = 2 * 5 * 60 * 1000;

  test("stops trusting the last answer after two rounds when the pull request cannot be read", async () => {
    const { world, holds, round } = setUp();
    await round();
    const id = waitingId();
    world.snapshot = () => ({ ok: false, failure: "gh_network" });
    world.now = new Date(world.now.getTime() + TWO_ROUNDS_MS + 1);

    await round();

    expect(holds.labelOf(id)).toBeUndefined();
  });

  test("stops trusting the last answer after two rounds when the limit of the calls was reached", async () => {
    const { world, holds, round } = setUp();
    await round();
    const id = waitingId();
    world.snapshot = () => ({ ok: false, failure: "gh_rate_limited" });
    world.now = new Date(world.now.getTime() + TWO_ROUNDS_MS + 1);

    await round();

    expect(holds.labelOf(id)).toBeUndefined();
  });

  test("stops trusting the last answer after two rounds when the undecided reviews cannot be read", async () => {
    let calls = 0;
    const real = createSqliteReviewHandoffStore(db);
    const { world, holds, round } = setUp({
      listUndecided: () => {
        calls += 1;
        if (calls > 1) throw new Error("no table");
        return real.listUndecided();
      },
    });
    await round();
    const id = waitingId();
    world.now = new Date(world.now.getTime() + TWO_ROUNDS_MS + 1);

    await round();

    expect(holds.labelOf(id)).toBeUndefined();
  });

  test("does not read again in the round after the limit of the calls was reached", async () => {
    const { world, round } = setUp();
    await round();
    world.snapshot = () => ({ ok: false, failure: "gh_rate_limited" });
    const before = world.reads;

    await round();

    expect(world.reads - before).toBe(1);
  });

  test("records that the label is gone when the review run of the findings was deleted", async () => {
    const { world, holds, round } = setUp();
    await round();
    const id = waitingId();
    db.run(sql`UPDATE review_finding_handoffs SET review_run_id = NULL`);
    const before = world.reads;

    await round();

    expect([holds.labelOf(id), world.reads - before]).toEqual(["gone", 0]);
  });

  test("forgets a request that is not waiting any more", async () => {
    const { holds, round } = setUp();
    await round();
    const id = waitingId();
    db.run(sql`UPDATE change_requests SET withdrawn_at = 1`);

    await round();

    expect(holds.labelOf(id)).toBeUndefined();
  });

  test("writes nothing when the review of pull requests was turned off during the read", async () => {
    const { world, holds, round } = setUp();
    await round();
    const id = waitingId();
    world.snapshot = () => ({ ok: true, value: snapshot({ labels: [] }) });
    world.duringRead = () => {
      world.settings = { ...world.settings, pullRequestReview: false };
    };

    await round();

    expect(holds.labelOf(id)).toBe("present");
  });

  test("hands the error of one request to the callback", async () => {
    const { world, round } = setUp();
    await round();
    world.snapshot = () => {
      throw new Error("boom");
    };

    await round();

    expect(world.errors).toHaveLength(1);
  });

  test("hands the error of the read of the requests to the callback", async () => {
    const { world, round } = setUp({
      listQueuedFindingRequests: () => {
        throw new Error("no table");
      },
    });

    await round();

    expect(world.errors).toHaveLength(1);
  });
});
