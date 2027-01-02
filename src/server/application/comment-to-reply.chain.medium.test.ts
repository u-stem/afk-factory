import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { createCommentIntakeHolds } from "@/server/application/comment-intake-holds";
import type { GithubComments } from "@/server/application/ports/github-comments";
import { createPostGithubReplies } from "@/server/application/post-github-replies";
import { createQueryBackoff } from "@/server/application/query-backoff";
import { createReceiveGithubComments } from "@/server/application/receive-github-comments";
import { createRunWorld } from "@/server/application/run-world.test-support";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type {
  GithubCommentContent,
  GithubCommentMeta,
} from "@/server/domain/github-comment";
import { localNamesOf } from "@/server/domain/local-names";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteChangeRequestRepository } from "@/server/infrastructure/db/sqlite-change-request-repository";
import { createSqliteCommentIntakeStore } from "@/server/infrastructure/db/sqlite-comment-intake-store";
import { createSqliteReplyPostStore } from "@/server/infrastructure/db/sqlite-reply-post-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { createPostTextPreparer } from "@/server/infrastructure/markdown/post-text-preparer";

// 連鎖: GitHub のコメントを受け取る -> 依頼が修正の実行を始める -> 返信を GitHub に書く(手元の名前を含む返信は止める)。
// 1つの SQLite を、前の段が書いた値のまま次の段に渡す。段の間に、DB への書き込みを挟まない。
// 外への通信、サーバー、エージェントのプロセスは使わない。GitHub と git と、エージェントの答えだけがメモリの偽である。
//
// ここで確かめるのは、次のとおりである。
// - 返信の投稿の状態(書かれる、手元のパスで止まる)、書かれた本文の枠、本文に引用の行がないこと、受け取ったコメントへの目のリアクション
// 各段の単独の振る舞いは、receive-github-comments、start-next-work-item、run-work-item-revise、post-github-replies の small / medium が持つ。

const T0 = new Date("2026-12-09T00:00:00.000Z");
const FIRST_TICK = new Date("2026-12-09T01:00:00.000Z");
const WRITTEN = [
  new Date("2026-12-09T02:00:00.000Z"),
  new Date("2026-12-09T02:01:00.000Z"),
  new Date("2026-12-09T02:02:00.000Z"),
];
// 3つのコメントの後、静かな時間が過ぎた後の時刻。
const RECEIVED_AT = new Date("2026-12-09T03:00:00.000Z");
const POSTED_AT = new Date("2026-12-09T03:30:00.000Z");
const START = "a".repeat(40);
const HEAD = "b".repeat(40);
const ME = { kind: "user", id: "U_me" } as const;
const PR_URL = "https://github.com/acme/web/pull/7";
// この Mac のユーザー名を、パスの1区切りに含む、ホームの外のパス。書き換えられず、返信は止まる。
const LOCAL_NOTE = "/srv/alice/notes/orders.md";

let db: AppDatabase;
let now: Date;

beforeEach(() => {
  db = openTestDatabase();
  now = FIRST_TICK;
});

afterEach(() => {
  db.$client.close();
});

// PR を作った実行 run-1 を持つ、確認待ちのタスク。run-1 が push したコミットは `HEAD` である。
function inReview() {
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
    startSha: START,
    prNumber: 7,
    prUrl: PR_URL,
    pushedSha: HEAD,
    defaultBranch: "main",
    finishedAt: T0,
  });
}

function metaOf(id: string, createdAt: Date): GithubCommentMeta {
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
  };
}

function contentOf(meta: GithubCommentMeta): GithubCommentContent {
  return {
    kind: meta.kind,
    id: meta.id,
    updatedAt: meta.updatedAt,
    editor: null,
    isMinimized: false,
    body: `Question in ${meta.id}`,
    path: null,
    line: null,
    originalLine: null,
    startLine: null,
    diffHunk: null,
    commitOid: null,
    outdated: false,
  };
}

// 3つの会話のコメントが付いた PR を持つ、メモリの GitHub。書き込みも受ける。
function createFakeGithub(headOf: () => string) {
  const comments = [
    metaOf("IC_1", WRITTEN[0] ?? T0),
    metaOf("IC_2", WRITTEN[1] ?? T0),
    metaOf("IC_3", WRITTEN[2] ?? T0),
  ];
  const reactions: string[] = [];
  const written: string[] = [];
  const reading: Pick<
    GithubComments,
    "readPullRequest" | "readPullRequestHead" | "readContents"
  > = {
    readPullRequest: async () => ({
      ok: true,
      value: {
        viewerId: "U_me",
        pullRequest: {
          id: "PR_1",
          author: ME,
          headSha: headOf(),
          state: "OPEN",
        },
        comments,
        truncated: false,
      },
    }),
    readPullRequestHead: async () => ({
      ok: true,
      value: { id: "PR_1", state: "OPEN", headSha: headOf() },
    }),
    readContents: async (requested) => ({
      ok: true,
      value: {
        contents: comments
          .filter((comment) =>
            requested.some((wanted) => wanted.id === comment.id),
          )
          .map(contentOf),
        refused: new Set<string>(),
      },
    }),
  };
  return { reading, reactions, written };
}

// 3つの答え。2つ目だけが、この Mac のユーザー名を含むパスを案内する。
const ANSWERS = [
  "桁数の上限は、20 です。コードは変えていません。",
  `手元のメモにまとめてあります。${LOCAL_NOTE} を見てください。コードは変えていません。`,
  "並び順は、更新の新しい順です。コードは変えていません。",
] as const;

// 受け取り、着手、実行、返信の投稿を、同じ DB で組む。
function setUp() {
  inReview();
  const changeRequests = createSqliteChangeRequestRepository(db);
  const runs = createSqliteRunRepository(db);
  const items = createSqliteWorkItemRepository(db);
  const world = createRunWorld(db, {
    now: () => now,
    originHead: HEAD,
    startSha: START,
    repository: "acme/web",
    branch: "feature/afk-1",
    commits: false,
    replies: (count) =>
      Array.from({ length: count }, (_, index) => ({
        entry: index + 1,
        kind: "answer" as const,
        body: ANSWERS[index] ?? "",
      })),
  });
  const fake = createFakeGithub(() => world.pullRequestHead());
  let counter = 0;
  const receive = createReceiveGithubComments({
    runs,
    workItems: items,
    changeRequests,
    store: createSqliteCommentIntakeStore(db),
    reviewPosts: { factoryNodeIds: () => new Set() },
    comments: fake.reading,
    reactions: {
      addEyes: async ({ subjectId }) => {
        fake.reactions.push(subjectId);
        return { ok: true };
      },
    },
    pause: async () => undefined,
    holds: createCommentIntakeHolds(),
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    backoff: createQueryBackoff(),
    clock: { now: () => now },
    idGenerator: { generate: () => `id-${(counter += 1)}` },
    onMayStart: () => undefined,
    log: () => undefined,
  });
  const store = createSqliteReplyPostStore(db);
  store.enabledAt(T0);
  let posted = 0;
  const post = createPostGithubReplies({
    onFailure: () => {},
    settings: {
      get: () => ({
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: true,
        pullRequestReviewPosting: true,
      }),
    },
    store,
    comments: fake.reading,
    replies: {
      resolveThread: async () => ({ ok: true }),
      hideReview: async () => ({ ok: true }),
      replyToThread: async () => {
        throw new Error("the comments of this chain are in the conversation");
      },
      commentOnPullRequest: async ({ body }) => {
        posted += 1;
        fake.written.push(body);
        return {
          ok: true,
          comment: { nodeId: `POSTED_${posted}`, url: `${PR_URL}#c${posted}` },
        };
      },
    },
    leaks: { scanText: async () => ({ kind: "clean" }) },
    runs,
    // 実機と同じ組み方(`localNamesOf`)で、手元の名前を決める。
    local: localNamesOf(
      {
        data: "/Users/alice/.local/share/afktory",
        login: "/Users/alice/.local/share/afktory/claude",
        source: "/Users/alice/src/afktory",
        home: "/Users/alice",
      },
      "alice",
      { person: "", computers: [] },
    ),
    markdown: createPostTextPreparer(),
    clock: { now: () => now },
    pause: async () => undefined,
    idGenerator: { generate: () => crypto.randomUUID() },
    log: () => undefined,
  });
  return { receive, post, fake, world, changeRequests, items, runs };
}

// 受け取りの最初の回の後、コメントが付き、静かな時間が過ぎた後の回で、依頼になる。
async function receiveAll(world: ReturnType<typeof setUp>) {
  await world.receive();
  now = RECEIVED_AT;
  await world.receive();
}

function postStates(): unknown[][] {
  return db.values(
    sql`SELECT entry_id, state, reason FROM github_posts ORDER BY entry_id`,
  );
}

describe("comments on a pull request, from the receipt to the reply", () => {
  test("queues the three comments as one request of the item", async () => {
    const world = setUp();

    await receiveAll(world);

    expect(
      world.changeRequests
        .findQueued("item-1")
        ?.entries.map((entry) => entry.github?.nodeId),
    ).toEqual(["IC_1", "IC_2", "IC_3"]);
  });

  test("marks the received comments with the eyes reaction", async () => {
    const world = setUp();

    await receiveAll(world);

    expect(world.fake.reactions).toEqual(["IC_1", "IC_2", "IC_3"]);
  });

  test("starts a revision run of the item from the queued request", async () => {
    const world = setUp();
    await receiveAll(world);

    const idle = await world.world.startNext();
    await world.world.settled();

    expect([idle, world.runs.findById("run-new-1")?.result]).toEqual([
      { started: "item-1" },
      "succeeded",
    ]);
  });

  test("records an answer for every comment of the request that the run read", async () => {
    const world = setUp();
    await receiveAll(world);
    await world.world.startNext();
    await world.world.settled();

    expect(
      world.changeRequests
        .findByRunId("run-new-1")
        ?.entries.map((entry) => entry.reply?.kind),
    ).toEqual(["answer", "answer", "answer"]);
  });

  test("puts the item back in review after the answers", async () => {
    const world = setUp();
    await receiveAll(world);
    await world.world.startNext();
    await world.world.settled();

    expect(world.items.findById("item-1")?.status).toBe("in_review");
  });

  test("posts the replies that are safe and holds the one that names a path of this Mac", async () => {
    const world = setUp();
    await receiveAll(world);
    await world.world.startNext();
    await world.world.settled();
    now = POSTED_AT;

    await world.post();

    expect(
      postStates().map(
        ([, state, reason]) => `${String(state)}:${String(reason)}`,
      ),
    ).toEqual(["posted:null", "held:local_path", "posted:null"]);
  });

  test("writes only the two safe replies, and never the path of this Mac", async () => {
    const world = setUp();
    await receiveAll(world);
    await world.world.startNext();
    await world.world.settled();
    now = POSTED_AT;

    await world.post();

    expect(world.fake.written.map((body) => body.includes("alice"))).toEqual([
      false,
      false,
    ]);
  });

  test("writes the two replies in the frame of the factory", async () => {
    const world = setUp();
    await receiveAll(world);
    await world.world.startNext();
    await world.world.settled();
    now = POSTED_AT;

    await world.post();

    expect(
      world.fake.written.map(
        (body) =>
          body.startsWith("<!-- afktory -->\n") &&
          body.endsWith("\n\n<sub>afktory による自動の返信です</sub>"),
      ),
    ).toEqual([true, true]);
  });

  test("writes no line of a reply as a quote", async () => {
    const world = setUp();
    await receiveAll(world);
    await world.world.startNext();
    await world.world.settled();
    now = POSTED_AT;

    await world.post();

    expect(
      world.fake.written.map((body) =>
        body.split("\n").some((line) => line.startsWith(">")),
      ),
    ).toEqual([false, false]);
  });
});
