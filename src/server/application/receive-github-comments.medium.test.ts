import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createCommentIntakeHolds } from "@/server/application/comment-intake-holds";
import type { GithubComments } from "@/server/application/ports/github-comments";
import type { StatusChange } from "@/server/application/ports/work-item-repository";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createReceiveGithubComments } from "@/server/application/receive-github-comments";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type {
  GithubCommentContent,
  GithubCommentMeta,
} from "@/server/domain/github-comment";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteCommentIntakeStore } from "@/server/infrastructure/db/sqlite-comment-intake-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const T0 = new Date("2026-12-09T00:00:00.000Z");
// 1回目の確かめの時刻。受け取りを動かした時刻になる。
const FIRST_TICK = new Date("2026-12-09T01:00:00.000Z");
const HEAD = "a".repeat(40);
const ME = { kind: "user", id: "U_me" } as const;

let db: AppDatabase;
let now: Date;

beforeEach(() => {
  db = openTestDatabase();
  now = FIRST_TICK;
});

afterEach(() => {
  db.$client.close();
});

function meta(
  id: string,
  createdAt: Date,
  overrides: Partial<GithubCommentMeta> = {},
): GithubCommentMeta {
  return {
    kind: "issue_comment",
    id,
    databaseId: 100,
    createdAt,
    updatedAt: createdAt,
    lastEditedAt: null,
    author: ME,
    editor: null,
    state: null,
    isMinimized: false,
    createdViaEmail: false,
    thread: null,
    ...overrides,
  };
}

function content(meta: GithubCommentMeta): GithubCommentContent {
  return {
    kind: meta.kind,
    id: meta.id,
    updatedAt: meta.updatedAt,
    editor: null,
    isMinimized: false,
    body: `Body of ${meta.id}`,
    path: null,
    line: null,
    originalLine: null,
    startLine: null,
    diffHunk: null,
    commitOid: null,
    outdated: false,
  };
}

// 確認待ちで、PR(7番)を作った実行 run-1 が、`HEAD` を push したタスクを足す。
function inReviewItem() {
  const items = createSqliteWorkItemRepository(db);
  const runs = createSqliteRunRepository(db);
  items.add({
    id: "item-1",
    source: "ui",
    title: "Add search",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    status: "in_review",
    createdAt: T0,
    updatedAt: T0,
  });
  runs.add({
    extensionRepository: null,
    extensionSha: null,
    id: "run-1",
    workItemId: "item-1",
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: T0,
  });
  runs.update("run-1", {
    result: "succeeded",
    prNumber: 7,
    prUrl: "https://github.com/acme/web/pull/7",
    pushedSha: HEAD,
    finishedAt: T0,
  });
  return { items, runs };
}

const REVISION_START: StatusChange = {
  at: T0,
  actor: "human",
  reason: "change_requested",
  runId: "run-2",
};

// コメントを返す偽の GitHub と、受け取りのユースケースを組む。保存先は、本物の SQLite である。
function setUp(
  comments: () => readonly GithubCommentMeta[],
  options: { duringRead?: () => void } = {},
) {
  const { items, runs } = inReviewItem();
  const changeRequests = createSqliteChangeRequestRepository(db);
  const store = createSqliteCommentIntakeStore(db);
  let counter = 0;
  const nudges = { count: 0 };
  const github: Pick<GithubComments, "readPullRequest" | "readContents"> = {
    readPullRequest: async () => ({
      ok: true,
      value: {
        viewerId: "U_me",
        pullRequest: { id: "PR_1", author: ME, headSha: HEAD, state: "OPEN" },
        comments: comments(),
        truncated: false,
      },
    }),
    readContents: async (requested) => {
      options.duringRead?.();
      const wanted = new Set(requested.map((comment) => comment.id));
      return {
        ok: true,
        value: {
          contents: comments()
            .filter((comment) => wanted.has(comment.id))
            .map(content),
          refused: new Set<string>(),
        },
      };
    },
  };
  const reacted: string[] = [];
  const receive = createReceiveGithubComments({
    runs,
    workItems: items,
    changeRequests,
    store,
    reviewPosts: { factoryNodeIds: () => new Set() },
    comments: github,
    reactions: {
      addEyes: async ({ subjectId }) => {
        reacted.push(subjectId);
        return { ok: true };
      },
    },
    pause: async () => undefined,
    holds: createCommentIntakeHolds(),
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    backoff: createQueryBackoff(),
    clock: { now: () => now },
    idGenerator: { generate: () => `id-${(counter += 1)}` },
    onMayStart: () => {
      nudges.count += 1;
    },
    log: () => undefined,
  });
  return { receive, items, runs, changeRequests, store, nudges, reacted };
}

function bodies(world: ReturnType<typeof setUp>): string[] {
  return (
    world.changeRequests.findQueued("item-1")?.entries.map((e) => e.body) ?? []
  );
}

const WRITTEN = new Date("2026-12-09T02:00:00.000Z");
const LATER = new Date("2026-12-09T03:00:00.000Z");

describe("the watermark", () => {
  test("is written on the first round", async () => {
    const world = setUp(() => []);

    await world.receive();

    expect(world.store.enabledAt(LATER)).toEqual(FIRST_TICK);
  });

  test("ignores the comments that were written before the first round", async () => {
    const before = new Date(FIRST_TICK.getTime() - 1);
    const world = setUp(() => [meta("IC_old", before)]);
    await world.receive();
    now = LATER;

    await world.receive();

    expect(bodies(world)).toEqual([]);
  });

  test("keeps the first time on the later rounds", async () => {
    const world = setUp(() => [meta("IC_mid", WRITTEN)]);
    await world.receive();
    now = LATER;

    await world.receive();

    expect(world.store.enabledAt(T0)).toEqual(FIRST_TICK);
  });

  test("still ignores a comment that was written before the first round on a later round", async () => {
    const before = new Date(FIRST_TICK.getTime() - 1);
    const world = setUp(() => [meta("IC_old", before)]);
    await world.receive();
    now = LATER;

    await world.receive();

    expect(bodies(world)).toEqual([]);
  });

  test("receives a comment that was written after the first round", async () => {
    const world = setUp(() => [meta("IC_new", WRITTEN)]);
    await world.receive();
    now = LATER;

    await world.receive();

    expect(bodies(world)).toEqual(["Body of IC_new"]);
  });
});

describe("the reaction of eyes", () => {
  test("is added once to a comment that became a request", async () => {
    const world = setUp(() => [meta("IC_1", WRITTEN)]);
    await world.receive();
    now = LATER;

    await world.receive();

    expect(world.reacted).toEqual(["IC_1"]);
  });

  test("is not added again on a later round", async () => {
    const world = setUp(() => [meta("IC_1", WRITTEN)]);
    await world.receive();
    now = LATER;
    await world.receive();

    await world.receive();

    expect(world.reacted).toEqual(["IC_1"]);
  });

  test("is added to the comment that arrived in a later round", async () => {
    let written = [meta("IC_1", WRITTEN)];
    const world = setUp(() => written);
    await world.receive();
    now = LATER;
    await world.receive();
    written = [...written, meta("IC_2", new Date(LATER.getTime() - 3600_000))];

    await world.receive();

    expect(world.reacted).toEqual(["IC_1", "IC_2"]);
  });
});

describe("the ledger", () => {
  test("records a received comment as ingested", async () => {
    const world = setUp(() => [meta("IC_1", WRITTEN)]);
    await world.receive();
    now = LATER;

    await world.receive();

    expect(
      db.values(sql`SELECT github_node_id, disposition FROM github_comments`),
    ).toEqual([["IC_1", "ingested"]]);
  });

  test("does not receive a comment twice", async () => {
    const world = setUp(() => [meta("IC_1", WRITTEN)]);
    await world.receive();
    now = LATER;
    await world.receive();

    await world.receive();

    expect(bodies(world)).toEqual(["Body of IC_1"]);
  });

  test("does not receive a comment again after its request was withdrawn", async () => {
    const world = setUp(() => [meta("IC_1", WRITTEN)]);
    await world.receive();
    now = LATER;
    await world.receive();
    world.changeRequests.withdrawQueued("item-1", LATER);

    await world.receive();

    expect(bodies(world)).toEqual([]);
  });

  test("does not receive a comment again after someone edited it", async () => {
    let edited = false;
    const world = setUp(() => [
      meta("IC_1", WRITTEN, edited ? { updatedAt: LATER } : {}),
    ]);
    await world.receive();
    now = LATER;
    await world.receive();
    world.changeRequests.withdrawQueued("item-1", LATER);
    edited = true;
    now = new Date(LATER.getTime() + 60 * 60 * 1000);

    await world.receive();

    expect(bodies(world)).toEqual([]);
  });

  test("records the comment of a resolved thread as skipped", async () => {
    const world = setUp(() => [
      meta("PRRC_1", WRITTEN, {
        kind: "review_comment",
        state: "SUBMITTED",
        thread: {
          id: "PRRT_1",
          rootId: "PRRC_root",
          resolved: true,
          authors: [{ kind: "user", id: "U_me" }],
        },
      }),
    ]);
    await world.receive();
    now = LATER;

    await world.receive();

    expect(
      db.values(sql`SELECT github_node_id, disposition FROM github_comments`),
    ).toEqual([["PRRC_1", "skipped"]]);
  });

  test("does not receive a comment of a thread that was resolved and then opened again", async () => {
    let resolved = true;
    const world = setUp(() => [
      meta("PRRC_1", WRITTEN, {
        kind: "review_comment",
        state: "SUBMITTED",
        thread: {
          id: "PRRT_1",
          rootId: "PRRC_root",
          resolved,
          authors: [{ kind: "user", id: "U_me" }],
        },
      }),
    ]);
    await world.receive();
    now = LATER;
    await world.receive();
    resolved = false;

    await world.receive();

    expect(bodies(world)).toEqual([]);
  });
});

describe("a request that starts while the text is read", () => {
  function startQueuedRequest(world: ReturnType<typeof setUp>) {
    world.items.startRevision({
      requestId: "req-queued",
      run: {
        extensionRepository: null,
        extensionSha: null,
        id: "run-2",
        workItemId: "item-1",
        attempt: 2,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: LATER,
        originRunId: "run-1",
        continuesRunId: null,
        startSha: HEAD,
        prNumber: 7,
        prUrl: "https://github.com/acme/web/pull/7",
        defaultBranch: "main",
      },
      change: REVISION_START,
    });
  }

  function seedQueuedRequest(world: ReturnType<typeof setUp>) {
    world.changeRequests.add({
      id: "req-queued",
      workItemId: "item-1",
      originRunId: "run-1",
      entries: [
        {
          id: "typed",
          kind: "screen",
          github: null,
          body: "Typed by a person",
        },
      ],
      requestedAt: T0,
    });
  }

  test("does not add the comments to the request that started", async () => {
    let world: ReturnType<typeof setUp> | undefined;
    const holder = () => {
      if (world === undefined) throw new Error("not ready");
      return world;
    };
    world = setUp(() => [meta("IC_1", WRITTEN)], {
      duringRead: () => startQueuedRequest(holder()),
    });
    seedQueuedRequest(world);
    await world.receive();
    now = LATER;

    await world.receive();

    expect(db.values(sql`SELECT body FROM change_request_entries`)).toEqual([
      ["Typed by a person"],
    ]);
  });

  test("does not consume the comments that it could not add", async () => {
    let world: ReturnType<typeof setUp> | undefined;
    const holder = () => {
      if (world === undefined) throw new Error("not ready");
      return world;
    };
    world = setUp(() => [meta("IC_1", WRITTEN)], {
      duringRead: () => startQueuedRequest(holder()),
    });
    seedQueuedRequest(world);
    await world.receive();
    now = LATER;

    await world.receive();

    expect(db.values(sql`SELECT * FROM github_comments`)).toEqual([]);
  });

  test("does not create a request for an item that is running", async () => {
    let world: ReturnType<typeof setUp> | undefined;
    const holder = () => {
      if (world === undefined) throw new Error("not ready");
      return world;
    };
    world = setUp(() => [meta("IC_1", WRITTEN)], {
      duringRead: () => startQueuedRequest(holder()),
    });
    seedQueuedRequest(world);
    await world.receive();
    now = LATER;

    await world.receive();

    expect(db.values(sql`SELECT id FROM change_requests`)).toEqual([
      ["req-queued"],
    ]);
  });

  test("creates a request when the queued request was withdrawn meanwhile", async () => {
    let world: ReturnType<typeof setUp> | undefined;
    const holder = () => {
      if (world === undefined) throw new Error("not ready");
      return world;
    };
    world = setUp(() => [meta("IC_1", WRITTEN)], {
      duringRead: () => holder().changeRequests.withdrawQueued("item-1", LATER),
    });
    seedQueuedRequest(world);
    await world.receive();
    now = LATER;

    await world.receive();

    expect(bodies(world)).toEqual(["Body of IC_1"]);
  });
});

describe("a queued request", () => {
  test("takes the comments after what a person typed", async () => {
    const world = setUp(() => [meta("IC_1", WRITTEN)]);
    world.changeRequests.add({
      id: "req-queued",
      workItemId: "item-1",
      originRunId: "run-1",
      entries: [
        {
          id: "typed",
          kind: "screen",
          github: null,
          body: "Typed by a person",
        },
      ],
      requestedAt: T0,
    });
    await world.receive();
    now = LATER;

    await world.receive();

    expect(bodies(world)).toEqual(["Typed by a person", "Body of IC_1"]);
  });

  test("does not ask the factory to start again", async () => {
    const world = setUp(() => [meta("IC_1", WRITTEN)]);
    world.changeRequests.add({
      id: "req-queued",
      workItemId: "item-1",
      originRunId: "run-1",
      entries: [
        {
          id: "typed",
          kind: "screen",
          github: null,
          body: "Typed by a person",
        },
      ],
      requestedAt: T0,
    });
    await world.receive();
    now = LATER;

    await world.receive();

    expect(world.nudges.count).toBe(0);
  });

  test("asks the factory to start after a new request", async () => {
    const world = setUp(() => [meta("IC_1", WRITTEN)]);
    await world.receive();
    now = LATER;

    await world.receive();

    expect(world.nudges.count).toBe(1);
  });
});

describe("the comments that a failed run did not answer", () => {
  test("go to the front of the next request", async () => {
    const world = setUp(() => [meta("IC_new", LATER)]);
    // 前の修正の実行が、答えずに失敗した。その依頼の GitHub のコメントが、答えを持たない。
    world.changeRequests.add({
      id: "req-prev",
      workItemId: "item-1",
      originRunId: "run-1",
      entries: [
        {
          id: "prev-1",
          kind: "issue_comment",
          github: {
            nodeId: "IC_prev",
            databaseId: 5,
            threadNodeId: null,
            path: null,
            line: null,
            originalLine: null,
            startLine: null,
            diffHunk: null,
            commitOid: null,
            outdated: false,
            inForeignThread: false,
            commentedAt: WRITTEN,
          },
          body: "Body of IC_prev",
        },
      ],
      requestedAt: T0,
    });
    world.items.startRevision({
      requestId: "req-prev",
      run: {
        extensionRepository: null,
        extensionSha: null,
        id: "run-2",
        workItemId: "item-1",
        attempt: 2,
        repository: "acme/web",
        branch: "feature/afk-1",
        startedAt: WRITTEN,
        originRunId: "run-1",
        continuesRunId: null,
        startSha: HEAD,
        prNumber: 7,
        prUrl: "https://github.com/acme/web/pull/7",
        defaultBranch: "main",
      },
      change: REVISION_START,
    });
    world.items.setStatus("item-1", "running", "in_review", {
      at: WRITTEN,
      actor: "factory",
      reason: "no_commits",
      runId: "run-2",
      run: { result: "failed", failureKind: "no_commits", finishedAt: WRITTEN },
    });
    await world.receive();
    now = new Date(LATER.getTime() + 60 * 60 * 1000);

    await world.receive();

    expect(bodies(world)).toEqual(["Body of IC_prev", "Body of IC_new"]);
  });
});
