import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq, sql } from "drizzle-orm";

import type { GithubComments } from "@/server/application/ports/github-comments";
import type { WriteAnswer } from "@/server/application/ports/github-replies";
import type { LeakScanResult } from "@/server/application/ports/leak-scanner";
import type { ReplyPostStore } from "@/server/application/ports/reply-post-store";
import {
  createPostGithubReplies,
  MAX_WRITES_PER_ROUND,
  type PostGithubReplies,
  READ_RETRY_BASE_MS,
  READ_RETRY_MAX_MS,
  WRITE_PAUSE_MS,
} from "@/server/application/post-github-replies";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/receive-github-comments";
import { UNREADABLE, type WorkflowRead } from "@/server/domain/ci-exposure";
import {
  FAILURE_NOTICE,
  MAX_POST_ATTEMPTS,
  POST_RETRY_DELAY_MS,
  STALE_POSTING_MS,
} from "@/server/domain/github-reply";
import type { PrTextLeakFinding } from "@/server/domain/leak-findings";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  FINISHED_AT,
  PUSHED_SHA,
  type SeededEntry,
  seedLaterRun,
  seedReplyRequest,
} from "@/server/infrastructure/db/reply-request.test-support";
import { changeRequestEntries } from "@/server/infrastructure/db/schema";
import { createSqliteReplyPostStore } from "@/server/infrastructure/db/sqlite-reply-post-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";

const START = new Date(FINISHED_AT.getTime() + 60_000);
const OTHER_SHA = "f".repeat(40);

let db: AppDatabase;
let now: Date;
// 返信の投稿を初めて動かした時刻。既定は、実行が終わる前。null なら、最初の回が今の時刻を書く。
let enabledAt: Date | null;

beforeEach(() => {
  db = openDatabase(":memory:");
  now = START;
  enabledAt = new Date(FINISHED_AT.getTime() - 3_600_000);
});

afterEach(() => {
  db.$client.close();
});

type Thread = { readonly threadId: string; readonly body: string };
type Conversation = { readonly pullRequestId: string; readonly body: string };

// 偽の ports が答える値と、受けた呼び出し。各テストは、必要なものだけを差し替える。
type WorkflowsAnswer = Awaited<
  ReturnType<
    Parameters<typeof createPostGithubReplies>[0]["ciExposure"]["readWorkflows"]
  >
>;

type HeadAnswer = Awaited<ReturnType<GithubComments["readPullRequestHead"]>>;

type PullRequestAnswer = Awaited<ReturnType<GithubComments["readPullRequest"]>>;

type Config = {
  // 読むたびに答えが違うときは、リポジトリと番号から答える関数にする。
  pullRequest:
    | PullRequestAnswer
    | ((fullName: string, number: number) => PullRequestAnswer);
  // 書き込みの直前に、もう一度読む PR の印。関数なら、読むたびに呼ぶ。
  head: HeadAnswer | (() => HeadAnswer);
  // 既定のブランチのワークフロー。
  workflows: WorkflowsAnswer;
  // ファクトリーが push したコミットのワークフロー。
  headWorkflows: WorkflowsAnswer;
  write: (call: Thread | Conversation) => WriteAnswer | Promise<WriteAnswer>;
  leak: LeakScanResult<PrTextLeakFinding>;
};

function pullRequestOf(
  overrides: { state?: string; headSha?: string } = {},
): PullRequestAnswer {
  return {
    ok: true,
    value: {
      viewerId: "U_me",
      pullRequest: {
        id: "PR_node",
        author: { kind: "user", id: "U_me" },
        headSha: overrides.headSha ?? PUSHED_SHA,
        state: overrides.state ?? "OPEN",
      },
      comments: [],
      truncated: false,
    },
  };
}

function headOf(
  overrides: { state?: string; headSha?: string } = {},
): HeadAnswer {
  return {
    ok: true,
    value: {
      id: "PR_node",
      state: overrides.state ?? "OPEN",
      headSha: overrides.headSha ?? PUSHED_SHA,
    },
  };
}

function setUp(
  overrides: Partial<Config> = {},
  wrapStore: (store: ReplyPostStore) => ReplyPostStore = (store) => store,
) {
  const config: Config = {
    pullRequest: pullRequestOf(),
    head: headOf(),
    workflows: { ok: true, value: [] },
    headWorkflows: { ok: true, value: [] },
    write: (call) => ({
      ok: true,
      comment: {
        nodeId: `POSTED_${"threadId" in call ? "thread" : "conversation"}_${posted.length}`,
        url:
          "threadId" in call
            ? `https://github.com/acme/web/pull/7#discussion_r${posted.length}`
            : `https://github.com/acme/web/pull/7#issuecomment-${posted.length}`,
      },
    }),
    leak: { kind: "clean" },
    ...overrides,
  };
  const posted: (Thread | Conversation)[] = [];
  const reads: string[] = [];
  const headReads: string[] = [];
  const workflowReads: string[] = [];
  const scans: { title: string; body: string }[] = [];
  const logs: string[] = [];
  const pauses: number[] = [];
  let nextId = 0;
  const base = createSqliteReplyPostStore(db);
  if (enabledAt !== null) base.enabledAt(enabledAt);
  const post: PostGithubReplies = createPostGithubReplies({
    store: wrapStore(base),
    comments: {
      readPullRequest: async (fullName, number) => {
        reads.push(`${fullName}#${number}`);
        return typeof config.pullRequest === "function"
          ? config.pullRequest(fullName, number)
          : config.pullRequest;
      },
      readPullRequestHead: async (fullName, number) => {
        headReads.push(`${fullName}#${number}`);
        return typeof config.head === "function" ? config.head() : config.head;
      },
    },
    replies: {
      replyToThread: async (input) => {
        posted.push(input);
        return config.write(input);
      },
      commentOnPullRequest: async (input) => {
        posted.push(input);
        return config.write(input);
      },
    },
    ciExposure: {
      readWorkflows: async (fullName, commit) => {
        workflowReads.push(
          commit === undefined ? fullName : `${fullName}@${commit}`,
        );
        return commit === undefined ? config.workflows : config.headWorkflows;
      },
    },
    leaks: {
      scanText: async ({ title, body }) => {
        scans.push({ title, body });
        return config.leak;
      },
    },
    runs: createSqliteRunRepository(db),
    local: { paths: ["/Users/alice"], userName: "alice" },
    clock: { now: () => now },
    // 本当には眠らない。呼ばれた長さだけを控える。
    pause: async (ms) => {
      pauses.push(ms);
    },
    idGenerator: {
      generate: () => {
        nextId += 1;
        return `id-${nextId}`;
      },
    },
    log: (message) => logs.push(message),
  });
  return {
    config,
    post,
    posted,
    reads,
    headReads,
    workflowReads,
    scans,
    logs,
    pauses,
  };
}

function seed(
  options: Omit<Parameters<typeof seedReplyRequest>[1], "item"> = {},
) {
  return seedReplyRequest(db, { item: "item-1", ...options });
}

// 同じ PR を別の作業項目として持つ、2つ目の依頼を足す。
function seedOther(
  options: Omit<Parameters<typeof seedReplyRequest>[1], "item"> = {},
) {
  return seedReplyRequest(db, { item: "item-2", ...options });
}

function records(): unknown[][] {
  return db.values(
    sql`SELECT entry_id, state, reason, attempts, comment_url FROM github_posts ORDER BY id`,
  );
}

function after(ms: number) {
  now = new Date(now.getTime() + ms);
}

const REVIEW_COMMENT: SeededEntry = {
  id: "e1",
  kind: "review_comment",
  reply: { kind: "fix", body: "ボタンの色を青にしました。" },
};

describe("a reply to a review comment", () => {
  test("goes into the thread of the comment, in the frame of a fix", async () => {
    const { post, posted } = setUp();
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect(posted).toEqual([
      {
        threadId: "THREAD_e1",
        body: "[自動返信]\n`0123456` で対応しました。\n\n> ボタンの色を青にしました。",
      },
    ]);
  });

  test("records that it was posted, with the link that GitHub returned", async () => {
    const { post } = setUp();
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect(records()).toEqual([
      [
        "e1",
        "posted",
        null,
        1,
        "https://github.com/acme/web/pull/7#discussion_r1",
      ],
    ]);
  });

  test("writes the posted comment on the ledger so that the receipt skips it", async () => {
    const { post } = setUp();
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect(
      db.values(
        sql`SELECT kind, github_node_id, disposition FROM github_comments`,
      ),
    ).toEqual([["review_comment", "POSTED_thread_1", "factory_posted"]]);
  });

  test("is skipped when the comment has no thread", async () => {
    const { post, posted } = setUp();
    seed({ entries: [REVIEW_COMMENT] });
    db.run(sql`UPDATE change_request_entries SET thread_node_id = NULL`);

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "skipped", "no_thread", 0, null]],
    ]);
  });
});

describe("a reply to a comment in the conversation or to a review", () => {
  test("goes to the conversation of the pull request, with the link of the comment", async () => {
    const { post, posted } = setUp();
    seed({
      entries: [
        {
          id: "e1",
          kind: "issue_comment",
          reply: { kind: "answer", body: "理由は次のとおりです。" },
        },
      ],
    });

    await post();

    expect(posted).toEqual([
      {
        pullRequestId: "PR_node",
        body: "[自動返信]\n質問に回答します。\n返信先: https://github.com/acme/web/pull/7#issuecomment-100\n\n> 理由は次のとおりです。",
      },
    ]);
  });

  test("links to the review", async () => {
    const { post, posted } = setUp();
    seed({
      entries: [
        {
          id: "e1",
          kind: "review",
          reply: { kind: "decline", body: "方針に合いません。" },
        },
      ],
    });

    await post();

    expect(posted).toEqual([
      {
        pullRequestId: "PR_node",
        body: "[自動返信]\n対応を見送りました。\n返信先: https://github.com/acme/web/pull/7#pullrequestreview-100\n\n> 方針に合いません。",
      },
    ]);
  });

  test("writes the posted comment on the ledger as a comment of the conversation", async () => {
    const { post } = setUp();
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(
      db.values(sql`SELECT kind, github_node_id FROM github_comments`),
    ).toEqual([["issue_comment", "POSTED_conversation_1"]]);
  });

  test("posts one comment for each entry, in the order of the entries", async () => {
    const { post, posted } = setUp();
    seed({
      entries: [
        { id: "e1", kind: "issue_comment" },
        { id: "e2", kind: "review" },
      ],
    });

    await post();

    expect(posted.map((call) => call.body.includes("e1"))).toEqual([
      true,
      false,
    ]);
  });

  test("keeps no link that is not of the same repository", async () => {
    const { post } = setUp({
      write: () => ({
        ok: true,
        comment: { nodeId: "IC_1", url: "https://evil.example/x" },
      }),
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(records()).toEqual([["e1", "posted", null, 1, null]]);
  });
});

describe("the entries that a person typed on the screen", () => {
  test("are never posted, and neither are their replies", async () => {
    const { post, posted } = setUp();
    seed({
      entries: [
        {
          id: "typed",
          kind: "screen",
          body: "画面で打った秘密の依頼の文です。",
          reply: { kind: "fix", body: "画面の依頼への答え" },
        },
        { id: "github", kind: "issue_comment" },
      ],
    });

    await post();

    expect(JSON.stringify(posted)).not.toMatch(/typed|画面/);
  });

  test("post nothing when a request has only them", async () => {
    const { post, posted, reads } = setUp();
    seed({ entries: [{ id: "typed", kind: "screen" }] });

    await post();

    expect([posted, reads]).toEqual([[], []]);
  });
});

describe("the gate of the workflows", () => {
  const workflow = (triggers: readonly string[]): WorkflowRead => ({
    path: ".github/workflows/a.yml",
    triggers,
    writePermissions: [],
  });

  test.each([
    "issue_comment",
    "pull_request_review_comment",
    "pull_request_review",
  ])("posts the frame only when a workflow runs on %s", async (trigger) => {
    const { post, posted } = setUp({
      workflows: { ok: true, value: [workflow([trigger])] },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(posted.map((call) => call.body)).toEqual([
      "[自動返信]\n質問に回答します。\n返信先: https://github.com/acme/web/pull/7#issuecomment-100\n\n内容は、ファクトリーの画面で読めます。",
    ]);
  });

  test("records the frame only with its reason", async () => {
    const { post } = setUp({
      workflows: { ok: true, value: [workflow(["issue_comment"])] },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(records().map((row) => row.slice(0, 3))).toEqual([
      ["e1", "posted_frame_only", "comment_workflow"],
    ]);
  });

  test("posts the frame only when the workflows cannot be read", async () => {
    const { post } = setUp({ workflows: { ok: true, value: UNREADABLE } });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(records().map((row) => row.slice(0, 3))).toEqual([
      ["e1", "posted_frame_only", "workflow_unreadable"],
    ]);
  });

  test("posts the frame only when one of the files cannot be read", async () => {
    const { post } = setUp({
      workflows: {
        ok: true,
        value: [{ path: ".github/workflows/x.yml", triggers: UNREADABLE }],
      },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(records().map((row) => row.slice(0, 3))).toEqual([
      ["e1", "posted_frame_only", "workflow_unreadable"],
    ]);
  });

  test("leaves the text of the agent out of the frame only", async () => {
    const { post, posted, scans } = setUp({
      workflows: { ok: true, value: [workflow(["issue_comment"])] },
    });
    seed({
      entries: [
        {
          id: "e1",
          kind: "issue_comment",
          reply: { kind: "answer", body: "本文の目印 MARKER-TEXT" },
        },
      ],
    });

    await post();

    expect([JSON.stringify(posted).includes("MARKER"), scans]).toEqual([
      false,
      [],
    ]);
  });

  test("posts the text when no workflow runs on a comment", async () => {
    const { post, posted } = setUp({
      workflows: { ok: true, value: [workflow(["push", "pull_request"])] },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(posted[0]?.body).toContain("Reply to e1");
  });

  test("reads the workflows at the commit that the factory pushed, too", async () => {
    const { post, workflowReads } = setUp();
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(workflowReads.at(-1)).toBe(`acme/web@${PUSHED_SHA}`);
  });

  test("posts the frame only when only the pushed commit has a workflow on a comment", async () => {
    const { post, posted } = setUp({
      headWorkflows: { ok: true, value: [workflow(["issue_comment"])] },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(posted.map((call) => call.body)).toEqual([
      "[自動返信]\n質問に回答します。\n返信先: https://github.com/acme/web/pull/7#issuecomment-100\n\n内容は、ファクトリーの画面で読めます。",
    ]);
  });

  test("records the reason when only the pushed commit has a workflow on a comment", async () => {
    const { post } = setUp({
      headWorkflows: { ok: true, value: [workflow(["pull_request_review"])] },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(records().map((row) => row.slice(0, 3))).toEqual([
      ["e1", "posted_frame_only", "comment_workflow"],
    ]);
  });

  test("posts the frame only when the pushed commit cannot be read", async () => {
    const { post } = setUp({ headWorkflows: { ok: true, value: UNREADABLE } });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(records().map((row) => row.slice(0, 3))).toEqual([
      ["e1", "posted_frame_only", "workflow_unreadable"],
    ]);
  });

  test("takes the workflow on a comment over a side that cannot be read", async () => {
    const { post } = setUp({
      workflows: { ok: true, value: UNREADABLE },
      headWorkflows: { ok: true, value: [workflow(["issue_comment"])] },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(records().map((row) => row.slice(0, 3))).toEqual([
      ["e1", "posted_frame_only", "comment_workflow"],
    ]);
  });

  test("posts the text only when both sides are clear", async () => {
    const { post, posted } = setUp({
      workflows: { ok: true, value: [workflow(["push"])] },
      headWorkflows: { ok: true, value: [workflow(["pull_request"])] },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(posted[0]?.body).toContain("Reply to e1");
  });

  test("reads the trigger names without regard to letter case", async () => {
    const { post } = setUp({
      headWorkflows: { ok: true, value: [workflow(["Issue_Comment"])] },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(records().map((row) => row.slice(0, 3))).toEqual([
      ["e1", "posted_frame_only", "comment_workflow"],
    ]);
  });

  test("posts nothing and records nothing when gh cannot read the pushed commit", async () => {
    const { post, posted } = setUp({
      headWorkflows: { ok: false, failure: "gh_network" },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect([posted, records()]).toEqual([[], []]);
  });

  test("holds off for a while after a rate limit of the pushed commit", async () => {
    const { config, post, workflowReads } = setUp({
      headWorkflows: { ok: false, failure: "gh_rate_limited" },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });
    await post();
    config.headWorkflows = { ok: true, value: [] };
    after(RATE_LIMIT_BACKOFF_MS - 1);

    await post();

    expect(workflowReads).toHaveLength(2);
  });

  test("reads the workflows of the repository of the pull request", async () => {
    const { post, workflowReads } = setUp();
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(workflowReads).toEqual(["acme/web", `acme/web@${PUSHED_SHA}`]);
  });

  test("posts nothing and records nothing when gh cannot read the workflows", async () => {
    const { post, posted } = setUp({
      workflows: { ok: false, failure: "gh_network" },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect([posted, records()]).toEqual([[], []]);
  });

  test("tries again on the next round when gh could not read the workflows", async () => {
    const { config, post, posted } = setUp({
      workflows: { ok: false, failure: "gh_network" },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });
    await post();
    config.workflows = { ok: true, value: [] };
    after(READ_RETRY_BASE_MS);

    await post();

    expect(posted).toHaveLength(1);
  });

  test("holds off for a while after a rate limit of the workflows", async () => {
    const { config, post, workflowReads } = setUp({
      workflows: { ok: false, failure: "gh_rate_limited" },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });
    await post();
    config.workflows = { ok: true, value: [] };
    after(RATE_LIMIT_BACKOFF_MS - 1);

    await post();

    expect(workflowReads).toHaveLength(1);
  });

  test("goes on after the rate limit has passed", async () => {
    const { config, post, posted } = setUp({
      workflows: { ok: false, failure: "gh_rate_limited" },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });
    await post();
    config.workflows = { ok: true, value: [] };
    after(RATE_LIMIT_BACKOFF_MS);

    await post();

    expect(posted).toHaveLength(1);
  });
});

describe("the gate of the rendering", () => {
  function replying(body: string): SeededEntry {
    return {
      id: "e1",
      kind: "issue_comment",
      reply: { kind: "answer", body },
    };
  }

  test("makes a mention, a reference and a slash command inert", async () => {
    const { post, posted } = setUp();
    seed({ entries: [replying("@user fixes #1\n/deploy now")] });

    await post();

    expect(posted[0]?.body).toContain("> `@user` fixes `#1`\n> `/deploy` now");
  });

  test.each([
    "bors merge",
    "bors r+",
    "ok to test",
    "test this please",
    "/deploy",
    "@dependabot merge",
    "/retest",
  ])(
    "lets no line of the comment begin with the agent's %j",
    async (command) => {
      const { post, posted } = setUp();
      seed({ entries: [replying(`${command}\n\n${command} now\n${command}`)] });

      await post();

      expect(
        (posted[0]?.body ?? "")
          .split("\n")
          .filter((line) => line.startsWith(command.slice(0, 3))),
      ).toEqual([]);
    },
  );

  test("leaves only the lines of the frame outside the quote", async () => {
    const { post, posted } = setUp();
    seed({ entries: [replying("理由\n\n別の段落\nbors merge")] });

    await post();

    expect(
      (posted[0]?.body ?? "")
        .split("\n")
        .filter((line) => !line.startsWith("> ")),
    ).toEqual([
      "[自動返信]",
      "質問に回答します。",
      "返信先: https://github.com/acme/web/pull/7#issuecomment-100",
      "",
    ]);
  });

  test("holds a reply that has a URL of another host", async () => {
    const { post, posted } = setUp();
    seed({ entries: [replying("see https://evil.example/x")] });

    await post();

    expect([posted, records()]).toEqual([[], [["e1", "held", "url", 0, null]]]);
  });

  test("lets through a URL of the same repository", async () => {
    const { post, posted } = setUp();
    seed({ entries: [replying("see https://github.com/acme/web/pull/3")] });

    await post();

    expect(posted).toHaveLength(1);
  });

  test("does not retry a held reply", async () => {
    const { post, posted } = setUp();
    seed({ entries: [replying("see https://evil.example/x")] });
    await post();
    after(24 * 3_600_000);

    await post();

    expect(posted).toEqual([]);
  });
});

describe("the gate of the names of this Mac and of the texts typed on the screen", () => {
  function replying(body: string): SeededEntry[] {
    return [
      { id: "e1", kind: "issue_comment", reply: { kind: "answer", body } },
    ];
  }

  test.each([
    ["the home folder", "ファイルは /Users/alice/work/a.ts です"],
    ["the user name as a segment of a path", "in /home/alice/code"],
  ])("holds a reply that has %s", async (_name, body) => {
    const { post, posted } = setUp();
    seed({ entries: replying(body) });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "held", "local_path", 0, null]],
    ]);
  });

  test("holds a reply that copies a long stretch of a text typed on the screen", async () => {
    const typed =
      "ログイン画面のボタンの色を青にして、さらに文字を大きくしてください";
    const { post, posted } = setUp();
    seed({
      entries: [
        { id: "typed", kind: "screen", body: typed },
        ...replying(`対応します。${typed.slice(3, 40)} とのことでした。`),
      ],
    });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "held", "copied_text", 0, null]],
    ]);
  });

  test("lets through a reply that shares only a short stretch", async () => {
    const { post, posted } = setUp();
    seed({
      entries: [
        { id: "typed", kind: "screen", body: "ボタンの色を青にしてください" },
        ...replying("ボタンの色を変えました。"),
      ],
    });

    await post();

    expect(posted).toHaveLength(1);
  });

  test("checks the texts of the earlier requests of the same pull request", async () => {
    const { post, posted } = setUp();
    const { origin } = seed({
      entries: replying(
        "共有する長い文です。共有する長い文です。共有する長い文です。",
      ),
    });
    db.run(sql`
      INSERT INTO change_requests (id, work_item_id, origin_run_id, requested_at)
      VALUES ('earlier', 'item-1', ${origin}, 0)`);
    db.run(sql`
      INSERT INTO change_request_entries (id, change_request_id, position, kind, body)
      VALUES ('typed', 'earlier', 0, 'screen', '共有する長い文です。共有する長い文です。共有する長い文です。')`);

    await post();

    expect(posted).toEqual([]);
  });
});

describe("the gate of the scan for secrets", () => {
  test("scans the plain text and the whole comment", async () => {
    const { post, scans } = setUp();
    seed({
      entries: [
        {
          id: "e1",
          kind: "issue_comment",
          reply: { kind: "answer", body: "ghp_abc を使います" },
        },
      ],
    });

    await post();

    expect(scans).toEqual([
      {
        title: "ghp_abc を使います",
        body: "[自動返信]\n質問に回答します。\n返信先: https://github.com/acme/web/pull/7#issuecomment-100\n\n> `ghp_abc` を使います",
      },
    ]);
  });

  test("holds a reply when the scan finds something", async () => {
    const { post, posted } = setUp({
      leak: {
        kind: "found",
        findings: [
          { kind: "pr_text", rule: "generic", field: "body", line: 1 },
        ],
      },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "held", "leak_found", 0, null]],
    ]);
  });

  test("holds a reply when the scan cannot finish", async () => {
    const { post, posted } = setUp({
      leak: { kind: "failed", detail: "gitleaks is missing" },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "held", "leak_scan_failed", 0, null]],
    ]);
  });

  test("never writes the reply or what the scan found to the log", async () => {
    const { post, logs } = setUp({
      leak: {
        kind: "found",
        findings: [
          { kind: "pr_text", rule: "SECRET-RULE", field: "body", line: 1 },
        ],
      },
    });
    seed({
      entries: [
        {
          id: "e1",
          kind: "issue_comment",
          reply: { kind: "answer", body: "TOKEN-IN-REPLY" },
        },
      ],
    });

    await post();

    expect(logs.join("\n")).not.toMatch(/TOKEN-IN-REPLY|SECRET-RULE/);
  });

  test("does not retry a held reply", async () => {
    const { config, post, posted } = setUp({
      leak: { kind: "failed", detail: "x" },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });
    await post();
    config.leak = { kind: "clean" };
    after(24 * 3_600_000);

    await post();

    expect(posted).toEqual([]);
  });
});

describe("the gate of the state of the pull request", () => {
  test.each([
    ["merged", "MERGED", "pull_request_merged"],
    ["closed", "CLOSED", "pull_request_closed"],
  ])(
    "posts nothing to a pull request that is %s",
    async (_name, state, reason) => {
      const { post, posted } = setUp({
        pullRequest: pullRequestOf({ state }),
      });
      seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

      await post();

      expect([posted, records()]).toEqual([
        [],
        [["e1", "skipped", reason, 0, null]],
      ]);
    },
  );

  test("posts nothing when the head is not the commit that the factory pushed", async () => {
    const { post, posted } = setUp({
      pullRequest: pullRequestOf({ headSha: OTHER_SHA }),
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "skipped", "head_changed", 0, null]],
    ]);
  });

  test("posts nothing when the factory has no commit that it pushed", async () => {
    const { post, posted } = setUp();
    seed({
      pushedSha: null,
      originPushedSha: null,
      entries: [{ id: "e1", kind: "issue_comment" }],
    });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "skipped", "head_changed", 0, null]],
    ]);
  });

  test("posts nothing when GitHub does not return the pull request", async () => {
    const { post, posted } = setUp({ pullRequest: { ok: true, value: null } });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "skipped", "pull_request_unreadable", 0, null]],
    ]);
  });

  test("records nothing and tries again when gh cannot read the pull request", async () => {
    const { config, post, posted } = setUp({
      pullRequest: { ok: false, failure: "gh_timeout" },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });
    await post();
    const recordedAfterFailure = records();
    config.pullRequest = pullRequestOf();
    after(READ_RETRY_BASE_MS);

    await post();

    expect([recordedAfterFailure, posted.length]).toEqual([[], 1]);
  });

  test("holds off for a while after a rate limit", async () => {
    const { post, reads } = setUp({
      pullRequest: { ok: false, failure: "gh_rate_limited" },
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });
    await post();
    after(RATE_LIMIT_BACKOFF_MS - 1);

    await post();

    expect(reads).toHaveLength(1);
  });

  test("reads the pull request of the repository once for the whole request", async () => {
    const { post, reads } = setUp();
    seed({
      entries: [
        { id: "e1", kind: "issue_comment" },
        { id: "e2", kind: "review" },
      ],
    });

    await post();

    expect(reads).toEqual(["acme/web#7"]);
  });

  test("does not read the pull request when there is nothing to post", async () => {
    const { post, reads } = setUp();
    seed({ entries: [{ id: "e1", kind: "issue_comment", reply: null }] });

    await post();

    expect(reads).toEqual([]);
  });
});

describe("a fix without a commit", () => {
  test("is skipped, because the frame of a fix names the commit", async () => {
    const { post, posted } = setUp();
    seed({ pushedSha: null, entries: [REVIEW_COMMENT] });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "skipped", "no_pushed_commit", 0, null]],
    ]);
  });

  test("is skipped even when only the frame would be posted", async () => {
    const { post, posted } = setUp({
      workflows: {
        ok: true,
        value: [
          {
            path: ".github/workflows/a.yml",
            triggers: ["issue_comment"],
            writePermissions: [],
          },
        ],
      },
    });
    seed({ pushedSha: null, entries: [REVIEW_COMMENT] });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "skipped", "no_pushed_commit", 0, null]],
    ]);
  });

  test("does not stop an answer that a run gave without a commit", async () => {
    const { post, posted } = setUp();
    seed({ pushedSha: null, entries: [{ id: "e1", kind: "issue_comment" }] });

    await post();

    expect(posted).toHaveLength(1);
  });
});

describe("a request whose run failed or was canceled", () => {
  test.each(["failed", "canceled"] as const)(
    "gets one comment in the conversation when the run %s",
    async (result) => {
      const { post, posted } = setUp();
      seed({
        result,
        entries: [
          REVIEW_COMMENT,
          { id: "e2", kind: "issue_comment", reply: null },
        ],
      });

      await post();

      expect(posted).toEqual([
        { pullRequestId: "PR_node", body: FAILURE_NOTICE },
      ]);
    },
  );

  test("never posts the replies of the entries that the run gave before it failed", async () => {
    const { post, posted } = setUp();
    seed({ result: "failed", entries: [REVIEW_COMMENT] });

    await post();

    expect(JSON.stringify(posted)).not.toContain("ボタン");
  });

  test("records the notice for the request", async () => {
    const { post } = setUp();
    seed({ result: "failed", entries: [REVIEW_COMMENT] });

    await post();

    expect(records()).toEqual([
      [
        null,
        "posted",
        null,
        1,
        "https://github.com/acme/web/pull/7#issuecomment-1",
      ],
    ]);
  });

  test("posts the notice only once", async () => {
    const { post, posted } = setUp();
    seed({ result: "failed", entries: [REVIEW_COMMENT] });
    await post();
    after(24 * 3_600_000);

    await post();

    expect(posted).toHaveLength(1);
  });

  test("does not post a notice when the request has no entry from GitHub", async () => {
    const { post, posted } = setUp();
    seed({ result: "failed", entries: [{ id: "typed", kind: "screen" }] });

    await post();

    expect(posted).toEqual([]);
  });

  test("is not posted when the pull request is closed", async () => {
    const { post, posted } = setUp({
      pullRequest: pullRequestOf({ state: "CLOSED" }),
    });
    seed({ result: "failed", entries: [REVIEW_COMMENT] });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [[null, "skipped", "pull_request_closed", 0, null]],
    ]);
  });

  test("is not posted when the pull request was merged, and says so", async () => {
    const { post, posted } = setUp({
      pullRequest: pullRequestOf({ state: "MERGED" }),
    });
    seed({ result: "failed", entries: [REVIEW_COMMENT] });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [[null, "skipped", "pull_request_merged", 0, null]],
    ]);
  });

  test("is not posted when the head is not the commit that the factory pushed", async () => {
    const { post, posted } = setUp({
      pullRequest: pullRequestOf({ headSha: OTHER_SHA }),
    });
    seed({ result: "failed", entries: [REVIEW_COMMENT] });

    await post();

    expect(posted).toEqual([]);
  });

  test("goes through no gate of the body", async () => {
    const { post, workflowReads, scans } = setUp();
    seed({ result: "failed", entries: [REVIEW_COMMENT] });

    await post();

    expect([workflowReads, scans]).toEqual([[], []]);
  });

  test("is posted even where the workflows react to comments, because it has no body", async () => {
    const { post, posted } = setUp({
      workflows: {
        ok: true,
        value: [
          {
            path: ".github/workflows/a.yml",
            triggers: ["issue_comment"],
            writePermissions: [],
          },
        ],
      },
    });
    seed({ result: "failed", entries: [REVIEW_COMMENT] });

    await post();

    expect(posted).toHaveLength(1);
  });
});

describe("a failure notice that came too late", () => {
  const NEWER_SHA = "9".repeat(40);

  test("is skipped when a later run pushed while the notice was waiting", async () => {
    const { config, post, posted } = setUp({
      write: () => ({ ok: false, outcome: "rejected" }),
    });
    seed({ result: "failed", pushedSha: null, entries: [REVIEW_COMMENT] });
    await post();
    seedLaterRun(db, { item: "item-1", pushedSha: NEWER_SHA });
    config.pullRequest = pullRequestOf({ headSha: NEWER_SHA });
    config.write = () => ({
      ok: true,
      comment: { nodeId: "N", url: "https://github.com/acme/web/pull/7#x" },
    });
    after(POST_RETRY_DELAY_MS);

    await post();

    expect(posted).toHaveLength(1);
  });

  test("records that a newer push made the notice untrue", async () => {
    const { config, post } = setUp({
      write: () => ({ ok: false, outcome: "rejected" }),
    });
    seed({ result: "failed", pushedSha: null, entries: [REVIEW_COMMENT] });
    await post();
    seedLaterRun(db, { item: "item-1", pushedSha: NEWER_SHA });
    config.pullRequest = pullRequestOf({ headSha: NEWER_SHA });
    after(POST_RETRY_DELAY_MS);

    await post();

    expect(records()).toEqual([[null, "skipped", "newer_push", 1, null]]);
  });

  test("is skipped when the first round could not read the pull request", async () => {
    const { config, post, posted } = setUp({
      pullRequest: { ok: false, failure: "gh_network" },
    });
    seed({ result: "failed", pushedSha: null, entries: [REVIEW_COMMENT] });
    await post();
    seedLaterRun(db, { item: "item-1", pushedSha: NEWER_SHA });
    config.pullRequest = pullRequestOf({ headSha: NEWER_SHA });
    after(60_000);

    await post();

    expect(posted).toEqual([]);
  });

  test("does not read the pull request for a notice that a push made untrue", async () => {
    const { post, reads } = setUp();
    seed({ result: "failed", pushedSha: null, entries: [REVIEW_COMMENT] });
    seedLaterRun(db, { item: "item-1", pushedSha: NEWER_SHA });

    await post();

    expect(reads).toEqual([]);
  });

  test("is still posted when the later run pushed nothing", async () => {
    const { post, posted } = setUp();
    seed({ result: "failed", pushedSha: null, entries: [REVIEW_COMMENT] });
    seedLaterRun(db, { item: "item-1", pushedSha: null });

    await post();

    expect(posted.map((comment) => comment.body)).toEqual([FAILURE_NOTICE]);
  });
});

describe("the state of the pull request just before a write", () => {
  test("is read again for each write", async () => {
    const { post, headReads } = setUp();
    seed({
      entries: [
        { id: "e1", kind: "issue_comment" },
        { id: "e2", kind: "review" },
        { id: "e3", kind: "issue_comment" },
      ],
    });

    await post();

    expect(headReads).toEqual(["acme/web#7", "acme/web#7", "acme/web#7"]);
  });

  test("is read again for the failure notice", async () => {
    const { post, headReads } = setUp();
    seed({ result: "failed", pushedSha: null, entries: [REVIEW_COMMENT] });

    await post();

    expect(headReads).toEqual(["acme/web#7"]);
  });

  test("is not read when nothing is written", async () => {
    const { post, headReads } = setUp();
    seed({
      entries: [
        {
          id: "e1",
          kind: "issue_comment",
          reply: { kind: "answer", body: "see https://example.com" },
        },
      ],
    });

    await post();

    expect(headReads).toEqual([]);
  });

  test("keeps the first write when the pull request has not changed", async () => {
    const { post, posted } = setUp();
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect(posted).toHaveLength(1);
  });

  test("stops a reply when the head moved after the first read", async () => {
    const { post, posted } = setUp({ head: headOf({ headSha: OTHER_SHA }) });
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "skipped", "head_changed", 0, null]],
    ]);
  });

  test("stops a reply when the pull request was closed after the first read", async () => {
    const { post, posted } = setUp({ head: headOf({ state: "CLOSED" }) });
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "skipped", "pull_request_closed", 0, null]],
    ]);
  });

  test("stops a reply when the pull request is gone after the first read", async () => {
    const { post, posted } = setUp({ head: { ok: true, value: null } });
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "skipped", "pull_request_unreadable", 0, null]],
    ]);
  });

  test("writes no intent when it stops the reply", async () => {
    const { post } = setUp({ head: headOf({ state: "CLOSED" }) });
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect(
      db.values(sql`SELECT count(*) FROM github_posts WHERE state = 'posting'`),
    ).toEqual([[0]]);
  });

  test("stops the failure notice, too", async () => {
    const { post, posted } = setUp({ head: headOf({ headSha: OTHER_SHA }) });
    seed({ result: "failed", pushedSha: null, entries: [REVIEW_COMMENT] });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [[null, "skipped", "head_changed", 0, null]],
    ]);
  });

  test("stops only the writes after the pull request changed", async () => {
    let reads = 0;
    const { post, posted } = setUp({
      head: () => {
        reads += 1;
        return reads === 1 ? headOf() : headOf({ state: "MERGED" });
      },
    });
    seed({
      entries: [
        { id: "e1", kind: "issue_comment" },
        { id: "e2", kind: "issue_comment" },
      ],
    });

    await post();

    expect([posted.length, records().map((row) => row.slice(0, 3))]).toEqual([
      1,
      [
        ["e1", "posted", null],
        ["e2", "skipped", "pull_request_merged"],
      ],
    ]);
  });

  test("goes on to the next round when gh cannot read the state", async () => {
    const { config, post, posted } = setUp({
      head: { ok: false, failure: "gh_network" },
    });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    config.head = headOf();
    after(READ_RETRY_BASE_MS);

    await post();

    expect([posted.length, records().length]).toEqual([1, 1]);
  });

  test("records nothing when gh cannot read the state", async () => {
    const { post, posted } = setUp({
      head: { ok: false, failure: "gh_network" },
    });
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect([posted, records()]).toEqual([[], []]);
  });

  test("holds off for a while after a rate limit of the read", async () => {
    const { config, post, headReads } = setUp({
      head: { ok: false, failure: "gh_rate_limited" },
    });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    config.head = headOf();
    after(RATE_LIMIT_BACKOFF_MS - 1);

    await post();

    expect(headReads).toHaveLength(1);
  });
});

describe("a read that fails for a reason other than a rate limit", () => {
  const FAILED: PullRequestAnswer = { ok: false, failure: "gh_network" };

  // 失敗が続く間に、読んだ回数を数える。待った分だけ時計を進めて、1回だけ回す。
  async function readsAfter(
    post: PostGithubReplies,
    reads: readonly string[],
    waitMs: number,
  ): Promise<number> {
    after(waitMs);
    await post();
    return reads.length;
  }

  test("is not tried again before the first interval", async () => {
    const { post, reads } = setUp({ pullRequest: FAILED });
    seed({ entries: [REVIEW_COMMENT] });
    await post();

    expect(await readsAfter(post, reads, READ_RETRY_BASE_MS - 1)).toBe(1);
  });

  test("is tried again once the first interval has passed", async () => {
    const { post, reads } = setUp({ pullRequest: FAILED });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    await readsAfter(post, reads, READ_RETRY_BASE_MS - 1);

    expect(await readsAfter(post, reads, 1)).toBe(2);
  });

  test("waits twice as long after the second failure", async () => {
    const { post, reads } = setUp({ pullRequest: FAILED });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    await readsAfter(post, reads, READ_RETRY_BASE_MS);

    expect(await readsAfter(post, reads, 2 * READ_RETRY_BASE_MS - 1)).toBe(2);
  });

  test("is tried again after twice the interval", async () => {
    const { post, reads } = setUp({ pullRequest: FAILED });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    await readsAfter(post, reads, READ_RETRY_BASE_MS);
    await readsAfter(post, reads, 2 * READ_RETRY_BASE_MS - 1);

    expect(await readsAfter(post, reads, 1)).toBe(3);
  });

  test("never waits longer than the limit", async () => {
    const { post, reads } = setUp({ pullRequest: FAILED });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    // 間隔は、2分、4分、8分、16分、32分、60分(上限)と伸びる。
    for (let failure = 1; failure <= 6; failure += 1) {
      await readsAfter(post, reads, READ_RETRY_MAX_MS);
    }
    const before = reads.length;

    await readsAfter(post, reads, READ_RETRY_MAX_MS - 1);
    const stillWaiting = reads.length;
    await readsAfter(post, reads, 1);

    expect([stillWaiting - before, reads.length - before]).toEqual([0, 1]);
  });

  test("reads only a few times in three days, not once a minute", async () => {
    const { post, reads } = setUp({ pullRequest: FAILED });
    seed({ entries: [REVIEW_COMMENT] });

    // 1分ごとの見張りを、5分ごとにまとめて確かめる。上限は60分なので、3日で百回に届かない。
    for (let step = 0; step < (3 * 24 * 60) / 5; step += 1) {
      await post();
      after(5 * 60_000);
    }

    expect(reads.length).toBeLessThan(100);
  });

  test("starts again from the first interval after a read that worked", async () => {
    const { config, post, reads } = setUp({ pullRequest: FAILED });
    seed({
      entries: Array.from({ length: MAX_WRITES_PER_ROUND + 2 }, (_, index) => ({
        id: `e${index}`,
        kind: "issue_comment" as const,
      })),
    });
    await post();
    await readsAfter(post, reads, READ_RETRY_BASE_MS);
    config.pullRequest = pullRequestOf();
    await readsAfter(post, reads, 2 * READ_RETRY_BASE_MS);
    config.pullRequest = FAILED;
    after(60_000);
    await post();
    const before = reads.length;

    await readsAfter(post, reads, READ_RETRY_BASE_MS - 1);
    const stillWaiting = reads.length;
    await readsAfter(post, reads, 1);

    expect([stillWaiting - before, reads.length - before]).toEqual([0, 1]);
  });

  test("does not hold back the other requests", async () => {
    const { post, posted } = setUp({
      pullRequest: (_fullName, number) =>
        number === 7 ? FAILED : pullRequestOf(),
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });
    seedOther({
      prNumber: 8,
      entries: [{ id: "e2", kind: "issue_comment" }],
    });

    await post();

    expect(posted).toHaveLength(1);
  });

  test("keeps holding back only the request that failed", async () => {
    const { post, reads } = setUp({
      pullRequest: (_fullName, number) =>
        number === 7 ? FAILED : pullRequestOf(),
    });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });
    seedOther({
      prNumber: 8,
      entries: Array.from({ length: MAX_WRITES_PER_ROUND + 1 }, (_, index) => ({
        id: `o${index}`,
        kind: "issue_comment" as const,
      })),
    });
    await post();
    after(60_000);

    await post();

    expect(reads).toEqual(["acme/web#7", "acme/web#8", "acme/web#8"]);
  });

  test("is not tried again at once when the workflows could not be read", async () => {
    const { post, workflowReads } = setUp({
      workflows: { ok: false, failure: "gh_network" },
    });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    after(READ_RETRY_BASE_MS - 1);

    await post();

    expect(workflowReads).toHaveLength(1);
  });

  test("is not tried again at once when the pushed commit could not be read", async () => {
    const { post, workflowReads } = setUp({
      headWorkflows: { ok: false, failure: "gh_network" },
    });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    after(READ_RETRY_BASE_MS - 1);

    await post();

    expect(workflowReads).toHaveLength(2);
  });

  test("is not tried again at once when the state before a write could not be read", async () => {
    const { post, headReads } = setUp({
      head: { ok: false, failure: "gh_network" },
    });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    after(READ_RETRY_BASE_MS - 1);

    await post();

    expect(headReads).toHaveLength(1);
  });

  test("does not read the state again for each of the replies of the same request", async () => {
    const { post, headReads } = setUp({
      head: { ok: false, failure: "gh_network" },
    });
    seed({
      entries: [
        { id: "e1", kind: "issue_comment" },
        { id: "e2", kind: "issue_comment" },
        { id: "e3", kind: "issue_comment" },
      ],
    });

    await post();

    expect(headReads).toHaveLength(1);
  });

  test("is not tried again at once after the request threw", async () => {
    const { post, reads } = setUp({}, (store) => ({
      ...store,
      begin: () => {
        throw new Error("database failure");
      },
    }));
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    after(READ_RETRY_BASE_MS - 1);

    await post();

    expect(reads).toHaveLength(1);
  });
});

describe("a request that goes wrong", () => {
  // 1つ目の依頼の権利を取るときだけ、例外を投げる。
  function throwingFirst(store: ReplyPostStore): ReplyPostStore {
    return {
      ...store,
      begin: (target, id, at) => {
        if (target.requestId === "request-of-item-1") {
          throw new Error("SECRET database failure");
        }
        return store.begin(target, id, at);
      },
    };
  }

  function seedTwo() {
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });
    seedOther({
      finishedAt: new Date(FINISHED_AT.getTime() + 1000),
      entries: [{ id: "e2", kind: "issue_comment" }],
    });
  }

  test("does not stop the requests that come after it", async () => {
    const { post, posted } = setUp({}, throwingFirst);
    seedTwo();

    await post();

    expect(posted).toHaveLength(1);
  });

  test("logs a fixed line with the ids, without the error", async () => {
    const { post, logs } = setUp({}, throwingFirst);
    seedTwo();

    await post();

    expect(logs).toContain(
      "Failed to post the replies of the change request request-of-item-1 (acme/web#7); going on with the next request",
    );
  });

  test("never writes the message of the error to the log", async () => {
    const { post, logs } = setUp({}, throwingFirst);
    seedTwo();

    await post();

    expect(logs.join("\n")).not.toContain("SECRET");
  });

  test("posts the other requests when a stored row of one is not valid", async () => {
    const { post, posted } = setUp();
    seedTwo();
    db.update(changeRequestEntries)
      .set({ replyKind: "weird" })
      .where(eq(changeRequestEntries.id, "e1"))
      .run();

    await post();

    expect(posted).toHaveLength(1);
  });

  test("logs the request that it left out because a stored row is not valid", async () => {
    const { post, logs } = setUp();
    seedTwo();
    db.update(changeRequestEntries)
      .set({ replyKind: "weird" })
      .where(eq(changeRequestEntries.id, "e1"))
      .run();

    await post();

    expect(logs).toContain(
      "Left out the change request request-of-item-1: a stored row is not valid",
    );
  });
});

describe("a request that is not ready or is out of the window", () => {
  test("is not posted while the run is running", async () => {
    const { post, posted, reads } = setUp();
    seed({ result: "running", finishedAt: null, entries: [REVIEW_COMMENT] });

    await post();

    expect([posted, reads]).toEqual([[], []]);
  });

  test("is not posted when the run ended long ago", async () => {
    const { post, posted } = setUp();
    seed({ entries: [REVIEW_COMMENT] });
    after(4 * 24 * 3_600_000);

    await post();

    expect(posted).toEqual([]);
  });

  test("is not posted when the answer is not there yet", async () => {
    const { post, posted } = setUp();
    seed({ entries: [{ id: "e1", kind: "issue_comment", reply: null }] });

    await post();

    expect(posted).toEqual([]);
  });
});

describe("a run that ended before the replies were enabled", () => {
  test("gets no reply, however recent it is", async () => {
    enabledAt = null;
    const { post, posted } = setUp();
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect(posted).toEqual([]);
  });

  test("gets no failure notice", async () => {
    enabledAt = null;
    const { post, posted } = setUp();
    seed({ result: "failed", pushedSha: null, entries: [REVIEW_COMMENT] });

    await post();

    expect(posted).toEqual([]);
  });

  test("is still left out on later rounds", async () => {
    enabledAt = null;
    const { post, posted } = setUp();
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    after(60_000);

    await post();

    expect(posted).toEqual([]);
  });

  test("leaves a run that ends after the first round to be posted", async () => {
    enabledAt = null;
    const { post, posted } = setUp();
    await post();
    seed({
      finishedAt: new Date(START.getTime() + 1000),
      entries: [REVIEW_COMMENT],
    });
    after(60_000);

    await post();

    expect(posted).toHaveLength(1);
  });

  test("gets a failure notice when it ended after the first round", async () => {
    enabledAt = null;
    const { post, posted } = setUp();
    await post();
    seed({
      result: "failed",
      pushedSha: null,
      finishedAt: new Date(START.getTime() + 1000),
      entries: [REVIEW_COMMENT],
    });
    after(60_000);

    await post();

    expect(posted.map((comment) => comment.body)).toEqual([FAILURE_NOTICE]);
  });

  test("keeps the time of the first round", async () => {
    enabledAt = null;
    const { post } = setUp();
    await post();
    const first = createSqliteReplyPostStore(db).enabledAt(new Date(0));
    after(3_600_000);
    await post();

    expect(createSqliteReplyPostStore(db).enabledAt(new Date(0))).toEqual(
      first,
    );
  });
});

describe("a rate limit of GitHub on a write", () => {
  const LIMITED: WriteAnswer = { ok: false, outcome: "rate_limited" };

  test("does not count as an attempt", async () => {
    const { post } = setUp({ write: () => LIMITED });
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect(records()).toEqual([["e1", "failed", "rate_limited", 0, null]]);
  });

  test("ends the round at once, so that no other reply is written", async () => {
    const { post, posted } = setUp({ write: () => LIMITED });
    seed({
      entries: [
        { id: "e1", kind: "issue_comment" },
        { id: "e2", kind: "issue_comment" },
      ],
    });

    await post();

    expect(posted).toHaveLength(1);
  });

  test("ends the round for the requests that come after, too", async () => {
    const { post, posted } = setUp({ write: () => LIMITED });
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });
    seedOther({
      finishedAt: new Date(FINISHED_AT.getTime() + 1000),
      entries: [{ id: "e2", kind: "issue_comment" }],
    });

    await post();

    expect(posted).toHaveLength(1);
  });

  test("holds off for as long as after a rate limit of a read", async () => {
    const { config, post, posted } = setUp({ write: () => LIMITED });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    config.write = () => ({
      ok: true,
      comment: { nodeId: "N", url: "https://github.com/acme/web/pull/7#x" },
    });
    after(RATE_LIMIT_BACKOFF_MS - 1);

    await post();

    expect(posted).toHaveLength(1);
  });

  test("posts the reply after the holding off, however often it was limited", async () => {
    const { config, post } = setUp({ write: () => LIMITED });
    seed({ entries: [REVIEW_COMMENT] });
    for (let round = 0; round < MAX_POST_ATTEMPTS + 1; round += 1) {
      await post();
      after(RATE_LIMIT_BACKOFF_MS);
    }
    config.write = () => ({
      ok: true,
      comment: { nodeId: "N", url: "https://github.com/acme/web/pull/7#x" },
    });

    await post();

    expect(records()).toEqual([
      ["e1", "posted", null, 1, "https://github.com/acme/web/pull/7#x"],
    ]);
  });

  test("ends the round when the failure notice is limited", async () => {
    const { post, posted } = setUp({ write: () => LIMITED });
    seed({ result: "failed", pushedSha: null, entries: [REVIEW_COMMENT] });
    seedOther({
      result: "failed",
      pushedSha: null,
      finishedAt: new Date(FINISHED_AT.getTime() + 1000),
      entries: [{ ...REVIEW_COMMENT, id: "e9" }],
    });

    await post();

    expect(posted).toHaveLength(1);
  });

  test("logs a fixed line without the reply", async () => {
    const { post, logs } = setUp({ write: () => LIMITED });
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect(logs).toContain(
      "Stopped posting to GitHub for a while: a rate limit on the reply of the change request request-of-item-1",
    );
  });
});

describe("the pace of the writes", () => {
  function manyEntries(count: number): SeededEntry[] {
    return Array.from({ length: count }, (_, index) => ({
      id: `e${index}`,
      kind: "issue_comment" as const,
    }));
  }

  test("puts a pause between two writes, and none before the first", async () => {
    const { post, pauses } = setUp();
    seed({ entries: manyEntries(3) });

    await post();

    expect(pauses).toEqual([WRITE_PAUSE_MS, WRITE_PAUSE_MS]);
  });

  test("puts a pause between the writes of two requests, too", async () => {
    const { post, pauses } = setUp();
    seed({ entries: [{ id: "e1", kind: "issue_comment" }] });
    seedOther({
      finishedAt: new Date(FINISHED_AT.getTime() + 1000),
      entries: [{ id: "e2", kind: "issue_comment" }],
    });

    await post();

    expect(pauses).toEqual([WRITE_PAUSE_MS]);
  });

  test("writes no more than the limit in a round", async () => {
    const { post, posted } = setUp();
    seed({ entries: manyEntries(MAX_WRITES_PER_ROUND + 3) });

    await post();

    expect(posted).toHaveLength(MAX_WRITES_PER_ROUND);
  });

  test("leaves the rest to the next round", async () => {
    const { post, posted } = setUp();
    seed({ entries: manyEntries(MAX_WRITES_PER_ROUND + 3) });
    await post();
    after(60_000);

    await post();

    expect(posted).toHaveLength(MAX_WRITES_PER_ROUND + 3);
  });

  test("writes the replies that the limit left, in their order", async () => {
    const { post, posted } = setUp();
    seed({ entries: manyEntries(MAX_WRITES_PER_ROUND + 3) });
    await post();
    const first = posted.length;
    after(60_000);

    await post();

    expect(
      posted
        .slice(first)
        .map((comment) => /Reply to (e\d+)/.exec(comment.body)?.[1]),
    ).toEqual(["e10", "e11", "e12"]);
  });

  test("records nothing for a reply that the limit left", async () => {
    const { post } = setUp();
    seed({ entries: manyEntries(MAX_WRITES_PER_ROUND + 3) });

    await post();

    expect(records()).toHaveLength(MAX_WRITES_PER_ROUND);
  });

  test("does not count a held reply as a write", async () => {
    const { post, posted } = setUp();
    seed({
      entries: [
        ...Array.from({ length: MAX_WRITES_PER_ROUND }, (_, index) => ({
          id: `h${index}`,
          kind: "issue_comment" as const,
          reply: { kind: "answer" as const, body: "see https://example.com" },
        })),
        { id: "last", kind: "issue_comment" as const },
      ],
    });

    await post();

    expect(posted).toHaveLength(1);
  });
});

describe("posting at most once", () => {
  test("does not post a reply that it posted", async () => {
    const { post, posted } = setUp();
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    after(24 * 3_600_000);

    await post();

    expect(posted).toHaveLength(1);
  });

  test("writes the intent before it calls GitHub", async () => {
    let seen: unknown[][] = [];
    const { post } = setUp({
      write: () => {
        seen = records();
        return { ok: false, outcome: "rejected" };
      },
    });
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect(seen).toEqual([["e1", "posting", null, 1, null]]);
  });

  test("does not call GitHub when the right to post is already taken", async () => {
    const { post, posted } = setUp();
    seed({ entries: [REVIEW_COMMENT] });
    db.run(sql`
      INSERT INTO github_posts (id, change_request_id, entry_id, state, attempts, updated_at)
      VALUES ('taken', 'request-of-item-1', 'e1', 'posting', 1, ${START.getTime()})`);

    await post();

    expect(posted).toEqual([]);
  });

  test("never posts again after an outcome that is unknown", async () => {
    const { config, post, posted } = setUp({
      write: () => ({ ok: false, outcome: "unknown" }),
    });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    config.write = () => ({
      ok: true,
      comment: { nodeId: "X", url: "https://github.com/acme/web/pull/7#a" },
    });
    after(24 * 3_600_000);

    await post();

    expect([posted.length, records()]).toEqual([
      1,
      [["e1", "failed", "unknown_outcome", 1, null]],
    ]);
  });

  test("tries again after a refusal, once the delay has passed", async () => {
    const { config, post, posted } = setUp({
      write: () => ({ ok: false, outcome: "rejected" }),
    });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    config.write = () => ({
      ok: true,
      comment: { nodeId: "X", url: "https://github.com/acme/web/pull/7#a" },
    });
    after(POST_RETRY_DELAY_MS);

    await post();

    expect([posted.length, records()]).toEqual([
      2,
      [["e1", "posted", null, 2, "https://github.com/acme/web/pull/7#a"]],
    ]);
  });

  test("does not try again before the delay has passed", async () => {
    const { post, posted } = setUp({
      write: () => ({ ok: false, outcome: "rejected" }),
    });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    after(POST_RETRY_DELAY_MS - 1);

    await post();

    expect(posted).toHaveLength(1);
  });

  test("stops trying after the limit of attempts", async () => {
    const { post, posted } = setUp({
      write: () => ({ ok: false, outcome: "rejected" }),
    });
    seed({ entries: [REVIEW_COMMENT] });
    for (let round = 0; round < MAX_POST_ATTEMPTS + 2; round += 1) {
      await post();
      after(POST_RETRY_DELAY_MS);
    }

    expect(posted).toHaveLength(MAX_POST_ATTEMPTS);
  });

  test("checks the gates again before it tries again", async () => {
    const { config, post, posted } = setUp({
      write: () => ({ ok: false, outcome: "rejected" }),
    });
    seed({ entries: [REVIEW_COMMENT] });
    await post();
    config.pullRequest = pullRequestOf({ state: "MERGED" });
    after(POST_RETRY_DELAY_MS);

    await post();

    expect([posted.length, records()]).toEqual([
      1,
      [["e1", "skipped", "pull_request_merged", 1, null]],
    ]);
  });

  test("never writes the reply to the log", async () => {
    const { post, logs } = setUp({
      write: () => ({ ok: false, outcome: "unknown" }),
    });
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect(logs.join("\n")).not.toContain("ボタン");
  });
});

describe("a server that stops in the middle of a post", () => {
  // GitHub を呼んだ後、結果を書く前に、サーバーが止まった。呼び出しが、結果を返さずに投げる。
  async function crashed(): Promise<Thread[]> {
    const calls: Thread[] = [];
    const { post } = setUp({
      write: (call) => {
        if ("threadId" in call) calls.push(call);
        throw new Error("the server stopped");
      },
    });
    seed({ entries: [REVIEW_COMMENT] });
    await post().catch(() => undefined);
    return calls;
  }

  test("leaves the intent that it wrote before the call", async () => {
    await crashed();

    expect(records()).toEqual([["e1", "posting", null, 1, null]]);
  });

  test("does not post again after a restart", async () => {
    await crashed();
    const restarted = setUp();
    after(60_000);

    await restarted.post();

    expect(restarted.posted).toEqual([]);
  });

  test("writes the post as unknown after a long time, and still does not post again", async () => {
    await crashed();
    const restarted = setUp();
    after(STALE_POSTING_MS + 1);

    await restarted.post();
    after(24 * 3_600_000);
    await restarted.post();

    expect([restarted.posted, records()]).toEqual([
      [],
      [["e1", "failed", "unknown_outcome", 1, null]],
    ]);
  });

  test("tells in the log that the outcome is unknown", async () => {
    await crashed();
    const restarted = setUp();
    after(STALE_POSTING_MS + 1);

    await restarted.post();

    expect(restarted.logs).toEqual([
      "Marked 1 post(s) to GitHub as unknown: the server stopped before it wrote the result",
    ]);
  });
});

describe("a record that another process wrote first", () => {
  test("does not call GitHub when the right to post is taken meanwhile", async () => {
    const { post, posted } = setUp({}, (store) => ({
      ...store,
      begin: () => false,
    }));
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect(posted).toEqual([]);
  });

  test("does not log a decision that it could not record", async () => {
    const { post, logs } = setUp(
      { pullRequest: pullRequestOf({ state: "CLOSED" }) },
      (store) => ({ ...store, settle: () => false }),
    );
    seed({ entries: [REVIEW_COMMENT] });

    await post();

    expect(logs).toEqual([]);
  });
});
