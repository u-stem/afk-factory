import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { READ_RETRY_BASE_MS } from "@/server/application/github-write-round";
import type { GithubComments } from "@/server/application/ports/github-comments";
import type { WriteAnswer } from "@/server/application/ports/github-replies";
import type { LeakScanResult } from "@/server/application/ports/leak-scanner";
import type { ReplyPostStore } from "@/server/application/ports/reply-post-store";
import { createPostGithubReplies } from "@/server/application/post-github-replies";
import { limitedReplyBody } from "@/server/domain/change-request";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import { REPLY_FOOTER } from "@/server/domain/github-reply";
import type { PrTextLeakFinding } from "@/server/domain/leak-findings";
import {
  MAX_POST_ATTEMPTS,
  POST_RETRY_DELAY_MS,
} from "@/server/domain/post-attempt";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  beginOne,
  FINISHED_AT,
  PUSHED_SHA,
  type SeededEntry,
  seedReplyRequest,
} from "@/server/infrastructure/db/reply-request.test-support";
import { createSqliteReplyPostStore } from "@/server/infrastructure/db/sqlite-reply-post-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { createPostTextPreparer } from "@/server/infrastructure/markdown/post-text-preparer";

// レビューの本文に書いた指摘への返信のテスト。PR の会話に、依頼ごとに1つにまとめて書く。
// 返信の投稿の全体の決まりは、`post-github-replies.medium.test.ts` が確かめる。

const START = new Date(FINISHED_AT.getTime() + 60_000);
const REVIEW_LINK = "https://github.com/acme/web/pull/7#pullrequestreview-9001";

let db: AppDatabase;
let now: Date;

beforeEach(() => {
  db = openTestDatabase();
  now = START;
});

afterEach(() => {
  db.$client.close();
});

type HeadAnswer = Awaited<ReturnType<GithubComments["readPullRequestHead"]>>;

type Config = {
  head: () => HeadAnswer;
  write: (index: number) => WriteAnswer;
  leak: LeakScanResult<PrTextLeakFinding>;
  folders: readonly { path: string; placeholder: string }[];
  settings: FactorySettings;
  /** 読んだ PR のコメントを、読み切れなかったか。 */
  truncated: boolean;
};

function setUp(
  overrides: Partial<Config> = {},
  wrapStore: (store: ReplyPostStore) => ReplyPostStore = (store) => store,
) {
  const config: Config = {
    head: () => ({
      ok: true,
      value: { id: "PR_node", state: "OPEN", headSha: PUSHED_SHA },
    }),
    write: (index) => ({
      ok: true,
      comment: {
        nodeId: `IC_posted_${index}`,
        url: `https://github.com/acme/web/pull/7#issuecomment-${index}`,
      },
    }),
    leak: { kind: "clean" },
    folders: [{ path: "/Users/alice", placeholder: "~" }],
    settings: {
      ...DEFAULT_FACTORY_SETTINGS,
      pullRequestReview: true,
      pullRequestReviewPosting: true,
    },
    truncated: false,
    ...overrides,
  };
  // 書いた PR の会話のコメントの本文と、呼ばれた順の記録。
  const comments: string[] = [];
  const events: string[] = [];
  const reads: string[] = [];
  const scans: { title: string; body: string }[] = [];
  let nextId = 0;
  const base = createSqliteReplyPostStore(db);
  base.enabledAt(new Date(FINISHED_AT.getTime() - 3_600_000));
  const post = createPostGithubReplies({
    onFailure: () => {},
    settings: { get: () => config.settings },
    store: wrapStore(base),
    comments: {
      readPullRequest: async () => {
        reads.push("pull request");
        return {
          ok: true,
          value: {
            viewerId: "U_me",
            pullRequest: {
              id: "PR_node",
              author: { kind: "user", id: "U_me" },
              headSha: PUSHED_SHA,
              state: "OPEN",
            },
            comments: [],
            truncated: config.truncated,
          },
        };
      },
      readPullRequestHead: async () => config.head(),
    },
    replies: {
      replyToThread: async () => {
        events.push("reply");
        return { ok: false, outcome: "rejected" };
      },
      commentOnPullRequest: async (input) => {
        events.push("comment");
        comments.push(input.body);
        return config.write(comments.length);
      },
      hideReview: async () => ({ ok: true }),
      resolveThread: async () => {
        events.push("resolve");
        return { ok: true };
      },
    },
    leaks: {
      scanText: async (input) => {
        scans.push({ title: input.title, body: input.body });
        return config.leak;
      },
    },
    runs: createSqliteRunRepository(db),
    local: {
      folders: config.folders,
      // リポジトリの持ち主と同じ、コンピューターの名前。
      people: [{ name: "acme", placeholder: "AFKTORY_COMPUTER" }],
      userName: "alice",
    },
    markdown: createPostTextPreparer(),
    clock: { now: () => now },
    pause: async () => {},
    idGenerator: {
      generate: () => {
        nextId += 1;
        return `id-${nextId}`;
      },
    },
    log: () => {},
  });
  return { config, post, comments, events, reads, scans };
}

const WHOLE_FIX: SeededEntry = {
  id: "f1",
  kind: "review_finding",
  reply: { kind: "fix", body: "ガードを足しました。" },
  finding: { path: null, line: null, index: 0, review: "r1", title: "Guard" },
};

const WHOLE_ANSWER: SeededEntry = {
  id: "f2",
  kind: "review_finding",
  reply: { kind: "answer", body: "順序が要らないためです。" },
  finding: {
    path: null,
    line: null,
    index: 1,
    review: "r1",
    label: "q",
    title: "Why a map?",
  },
};

function seed(options: Partial<Parameters<typeof seedReplyRequest>[1]> = {}) {
  return seedReplyRequest(db, {
    item: "item-1",
    entries: [WHOLE_FIX, WHOLE_ANSWER],
    ...options,
  });
}

function after(ms: number) {
  now = new Date(now.getTime() + ms);
}

function records(): unknown[][] {
  return db.values(
    sql`SELECT entry_id, state, reason, attempts, comment_node_id FROM github_posts ORDER BY entry_id`,
  );
}

describe("the answers to the findings that the review wrote in its body", () => {
  test("do not say fixed for a reply that was not written at a limit of the run", async () => {
    const { post, comments } = setUp();
    const body = limitedReplyBody("time_exceeded");
    seed({ entries: [{ ...WHOLE_FIX, reply: { kind: "fix", body } }] });

    await post();

    expect(comments[0]).toContain(
      `**⚠️ 返事を書けませんでした** ― ${PUSHED_SHA}\n\n${body}`,
    );
  });

  test("go into one comment of the conversation, in the frame of the bundle", async () => {
    const { post, comments } = setUp();
    seed();

    await post();

    expect(comments).toEqual([
      [
        "<!-- afktory -->",
        "レビューの本文に書いた指摘に回答します。",
        `返信先: ${REVIEW_LINK}`,
        "",
        "**[MUST]** Guard",
        `**✅ 対応しました** ― ${PUSHED_SHA}`,
        "",
        "ガードを足しました。",
        "",
        "**[Q]** Why a map?",
        "**💬 質問に回答します**",
        "",
        "順序が要らないためです。",
        "",
        REPLY_FOOTER,
      ].join("\n"),
    ]);
  });

  test("are written by one call, which counts as one write", async () => {
    const { post, events } = setUp();
    seed();

    await post();

    expect(events).toEqual(["comment"]);
  });

  test("keep one record for each finding, all with the same comment", async () => {
    const { post } = setUp();
    seed();

    await post();

    expect(records()).toEqual([
      ["f1", "posted", null, 1, "IC_posted_1"],
      ["f2", "posted", null, 1, "IC_posted_1"],
    ]);
  });

  test("are written on the ledger once as a post of the factory, so that the receipt never takes them", async () => {
    const { post } = setUp();
    seed();

    await post();

    expect(
      db.values(
        sql`SELECT kind, github_node_id, disposition FROM github_comments`,
      ),
    ).toEqual([["issue_comment", "IC_posted_1", "factory_posted"]]);
  });

  test("never resolve a thread", async () => {
    const { post, events } = setUp();
    seed();

    await post();

    expect(events).not.toContain("resolve");
  });

  test("leave out the link when the record of the review has no ID", async () => {
    const { post, comments } = setUp();
    seed({
      entries: [
        {
          ...WHOLE_FIX,
          finding: { ...WHOLE_FIX.finding, reviewDatabaseId: null },
        },
      ],
    });

    await post();

    expect(comments[0]).not.toContain("返信先:");
  });

  test("write the title as the text of the review body does, with the tags turned into characters", async () => {
    const { post, comments } = setUp();
    seed({
      entries: [
        {
          ...WHOLE_FIX,
          finding: { ...WHOLE_FIX.finding, title: "Use <b>bold</b>" },
        },
      ],
    });

    await post();

    expect(comments[0]).toContain("**[MUST]** Use &lt;b>bold&lt;/b>");
  });

  test("go through the gate of the secret values, with the whole comment", async () => {
    const { post, scans } = setUp();
    seed();

    await post();

    expect(scans.map((scan) => scan.body)).toEqual([
      expect.stringContaining("**[Q]** Why a map?"),
    ]);
  });

  test("are written for the findings of a whole pull request and for those that were not placed in a line", async () => {
    const { post, comments } = setUp();
    seed({
      entries: [
        WHOLE_FIX,
        {
          ...WHOLE_ANSWER,
          finding: {
            ...WHOLE_ANSWER.finding,
            path: "src/a.ts",
            thread: "body_only",
          },
        },
      ],
    });

    await post();

    expect(comments.length).toBe(1);
  });

  test("are not written for a finding that the run has not answered yet", async () => {
    const { post, comments } = setUp();
    seed({ entries: [{ ...WHOLE_FIX, reply: null }] });

    await post();

    expect([comments, records()]).toEqual([[], []]);
  });

  test("are not written for a finding that was an inline comment", async () => {
    const { post, events } = setUp();
    seed({
      entries: [
        {
          ...WHOLE_FIX,
          finding: { review: "r1", thread: "mapped", index: 0 },
        },
      ],
    });

    await post();

    // 行のコメントの指摘は、スレッドに返信する。会話には書かない。
    expect(events).not.toContain("comment");
  });

  test.each([
    ["not posted", "not_posted"],
    ["written as a draft", "draft"],
    ["without a post record", "no_post"],
    ["removed for good", "run_gone"],
  ] as const)(
    "are not written when the review was %s",
    async (_name, thread) => {
      const { post, events } = setUp();
      seed({
        entries: [{ ...WHOLE_FIX, finding: { ...WHOLE_FIX.finding, thread } }],
      });

      await post();

      expect([events, records()]).toEqual([[], []]);
    },
  );

  test("are not written when the pull request review is off", async () => {
    const { post, events } = setUp({
      settings: { ...DEFAULT_FACTORY_SETTINGS, pullRequestReview: false },
    });
    seed();

    await post();

    expect(events).toEqual([]);
  });

  test("are not written when the posting of reviews is off", async () => {
    const { post, events } = setUp({
      settings: {
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: true,
        pullRequestReviewPosting: false,
      },
    });
    seed();

    await post();

    expect(events).toEqual([]);
  });

  test("are written when the posting of reviews is off but the user asked for the review", async () => {
    const { post, events } = setUp({
      settings: {
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: true,
        pullRequestReviewPosting: false,
      },
    });
    seed({
      entries: [
        {
          ...WHOLE_FIX,
          finding: { ...WHOLE_FIX.finding, requested: true },
        },
      ],
    });

    await post();

    expect(events).toEqual(["comment"]);
  });

  test("are not written when the run failed, and no notice is written either", async () => {
    const { post, events } = setUp();
    seed({ result: "failed" });

    await post();

    expect([events, records()]).toEqual([[], []]);
  });

  test("are not written twice", async () => {
    const { post, comments } = setUp();
    seed();
    await post();
    after(POST_RETRY_DELAY_MS * 10);

    await post();

    expect(comments.length).toBe(1);
  });
});

describe("the answers to the findings in the body, when a finding is a fix with no commit", () => {
  test("skip that finding only", async () => {
    const { post } = setUp();
    seed({ pushedSha: null });

    await post();

    expect(records()).toEqual([
      ["f1", "skipped", "no_pushed_commit", 0, null],
      ["f2", "posted", null, 1, "IC_posted_1"],
    ]);
  });

  test("leave the skipped finding out of the comment", async () => {
    const { post, comments } = setUp();
    seed({ pushedSha: null });

    await post();

    expect(comments[0]).not.toContain("Guard");
  });
});

describe("the gates of the answers to the findings in the body", () => {
  test("hold every finding of the comment when the secret scan finds a value", async () => {
    const { post, events } = setUp({
      leak: {
        kind: "found",
        findings: [
          { kind: "pr_text", rule: "generic", field: "body", line: 1 },
        ],
      },
    });
    seed();

    await post();

    expect([events, records()]).toEqual([
      [],
      [
        ["f1", "held", "leak_found", 0, null],
        ["f2", "held", "leak_found", 0, null],
      ],
    ]);
  });

  test("hold every finding when the scan could not finish", async () => {
    const { post } = setUp({ leak: { kind: "failed", detail: "timeout" } });
    seed();

    await post();

    expect(records().map((record) => record.slice(1, 3))).toEqual([
      ["held", "leak_scan_failed"],
      ["held", "leak_scan_failed"],
    ]);
  });

  test("hold only the finding whose title has a name of this Mac", async () => {
    const { post, events } = setUp();
    seed({
      entries: [
        {
          ...WHOLE_FIX,
          finding: { ...WHOLE_FIX.finding, title: "in /home/alice/code" },
        },
        WHOLE_ANSWER,
      ],
    });

    await post();

    expect([events, records().map((record) => record.slice(1, 3))]).toEqual([
      ["comment"],
      [
        ["held", "local_path"],
        ["posted", null],
      ],
    ]);
  });

  test("hold only the finding whose rewriting does not settle, and bundle the others", async () => {
    // 書き換えた名前が、また同じパスに当たる。書き換えが、いつまでも落ち着かない。
    const { post, comments } = setUp({
      folders: [{ path: "/Users/alice", placeholder: "/Users/alice/a" }],
    });
    seed({
      entries: [
        {
          ...WHOLE_FIX,
          reply: { kind: "fix", body: "see /Users/alice" },
        },
        WHOLE_ANSWER,
      ],
    });

    await post();

    expect([
      comments.length,
      comments[0]?.includes("Guard"),
      comments[0]?.includes("Why a map?"),
      records().map((record) => record.slice(0, 3)),
    ]).toEqual([
      1,
      false,
      true,
      [
        ["f1", "held", "mention_found"],
        ["f2", "posted", null],
      ],
    ]);
  });

  test("hold the finding whose title does not settle", async () => {
    const { post } = setUp({
      folders: [{ path: "/Users/alice", placeholder: "/Users/alice/a" }],
    });
    seed({
      entries: [
        {
          ...WHOLE_FIX,
          finding: { ...WHOLE_FIX.finding, title: "see /Users/alice" },
        },
        WHOLE_ANSWER,
      ],
    });

    await post();

    expect(records().map((record) => record.slice(1, 3))).toEqual([
      ["held", "mention_found"],
      ["posted", null],
    ]);
  });

  test("write no comment when every finding is held for its rewriting", async () => {
    const { post, events } = setUp({
      folders: [{ path: "/Users/alice", placeholder: "/Users/alice/a" }],
    });
    seed({
      entries: [
        { ...WHOLE_FIX, reply: { kind: "fix", body: "see /Users/alice" } },
        {
          ...WHOLE_ANSWER,
          reply: { kind: "answer", body: "see /Users/alice" },
        },
      ],
    });

    await post();

    expect([events, records().map((record) => record.slice(1, 3))]).toEqual([
      [],
      [
        ["held", "mention_found"],
        ["held", "mention_found"],
      ],
    ]);
  });

  test("do not retry a held comment", async () => {
    const { post, events } = setUp({
      leak: {
        kind: "found",
        findings: [
          { kind: "pr_text", rule: "generic", field: "body", line: 1 },
        ],
      },
    });
    seed();
    await post();
    after(POST_RETRY_DELAY_MS * 10);

    await post();

    expect(events).toEqual([]);
  });

  test("skip every finding when the head of the pull request moved before the write", async () => {
    const { post, events } = setUp({
      head: () => ({
        ok: true,
        value: { id: "PR_node", state: "OPEN", headSha: "f".repeat(40) },
      }),
    });
    seed();

    await post();

    expect([events, records().map((record) => record.slice(1, 3))]).toEqual([
      [],
      [
        ["skipped", "head_changed"],
        ["skipped", "head_changed"],
      ],
    ]);
  });
});

describe("the write of the answers to the findings in the body", () => {
  test("records every finding as failed when GitHub refuses the comment", async () => {
    const { post } = setUp({
      write: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();

    await post();

    expect(records()).toEqual([
      ["f1", "failed", "rejected", 1, null],
      ["f2", "failed", "rejected", 1, null],
    ]);
  });

  test("writes the comment again for every finding after the delay, and the rows move together", async () => {
    let refuse = true;
    const { post, comments } = setUp({
      write: (index) =>
        refuse
          ? { ok: false, outcome: "rejected" }
          : {
              ok: true,
              comment: {
                nodeId: `IC_posted_${index}`,
                url: `https://github.com/acme/web/pull/7#issuecomment-${index}`,
              },
            },
    });
    seed();
    await post();
    refuse = false;
    after(POST_RETRY_DELAY_MS);

    await post();

    expect([comments.length, records()]).toEqual([
      2,
      [
        ["f1", "posted", null, 2, "IC_posted_2"],
        ["f2", "posted", null, 2, "IC_posted_2"],
      ],
    ]);
  });

  test("stops trying after the attempts are used up", async () => {
    const { post, comments } = setUp({
      write: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    for (let attempt = 0; attempt < MAX_POST_ATTEMPTS + 1; attempt += 1) {
      await post();
      after(POST_RETRY_DELAY_MS);
    }

    expect(comments.length).toBe(MAX_POST_ATTEMPTS);
  });

  test("records every finding as unknown, and never writes it again", async () => {
    const { post, comments } = setUp({
      write: () => ({ ok: false, outcome: "unknown" }),
    });
    seed();
    await post();
    after(POST_RETRY_DELAY_MS * 10);

    await post();

    expect([
      comments.length,
      records().map((record) => record.slice(1, 3)),
    ]).toEqual([
      1,
      [
        ["failed", "unknown_outcome"],
        ["failed", "unknown_outcome"],
      ],
    ]);
  });

  test("stops the round on a rate limit, without counting the attempt", async () => {
    const { post } = setUp({
      write: () => ({ ok: false, outcome: "rate_limited" }),
    });
    seed();

    await post();

    expect(records()).toEqual([
      ["f1", "failed", "rate_limited", 0, null],
      ["f2", "failed", "rate_limited", 0, null],
    ]);
  });

  test("never writes a finding that is already posted again, and leaves it out of the new comment", async () => {
    const { post, comments } = setUp();
    const { request } = seed();
    // 1件目だけ、前に書き終えた記録がある。続きに、書き終えていない1件が残る。
    const store = createSqliteReplyPostStore(db);
    beginOne(store, { requestId: request, entryId: "f1" }, "p1", now);
    store.complete(
      { requestId: request, entryId: "f1" },
      {
        nodeId: "IC_before",
        url: null,
        kind: "issue_comment",
        originRunId: "origin-of-item-1",
      },
      now,
    );

    await post();

    expect([
      comments.length,
      comments[0]?.includes("Guard"),
      comments[0]?.includes("Why a map?"),
      records(),
    ]).toEqual([
      1,
      false,
      true,
      [
        ["f1", "posted", null, 1, "IC_before"],
        ["f2", "posted", null, 1, "IC_posted_1"],
      ],
    ]);
  });

  test("writes nothing, not even a record, when the right to write cannot be taken for the whole bundle", async () => {
    // 別の書き手が先に記録を書いて、権利を、全部は取れない。
    const { post, events } = setUp({}, (store) => ({
      ...store,
      beginAll: () => false,
    }));
    seed();

    await post();

    expect([events, records()]).toEqual([[], []]);
  });
});

describe("the answers to the findings in the body, beside the threads that cannot be found yet", () => {
  // 行のコメントの指摘。読んだ PR にスレッドがなく、コメントを読み切れていないので、スレッドがないとは言えない。
  const INLINE: SeededEntry = {
    id: "f3",
    kind: "review_finding",
    reply: { kind: "fix", body: "直しました。" },
    finding: { index: 2, review: "r3", thread: "mapped" },
  };

  test("are written in the round, and the thread is tried again later", async () => {
    const { post, comments, reads } = setUp({ truncated: true });
    seed({ entries: [INLINE, WHOLE_FIX] });

    await post();
    after(READ_RETRY_BASE_MS);
    await post();

    expect([comments.length, reads.length]).toEqual([1, 2]);
  });

  test("are not written again when the thread is tried again", async () => {
    const { post, events } = setUp({ truncated: true });
    seed({ entries: [INLINE, WHOLE_FIX] });

    await post();
    after(READ_RETRY_BASE_MS);
    await post();

    expect(events).toEqual(["comment"]);
  });
});

describe("the answers to the findings of two reviews in one request", () => {
  test("go into one comment for each review, with the link of that review", async () => {
    const { post, comments } = setUp();
    seed({
      entries: [
        WHOLE_FIX,
        {
          ...WHOLE_ANSWER,
          finding: {
            ...WHOLE_ANSWER.finding,
            review: "r2",
            index: 0,
            reviewDatabaseId: 9002,
          },
        },
      ],
    });

    await post();

    expect(
      comments.map((comment) =>
        comment.split("\n").find((line) => line.startsWith("返信先:")),
      ),
    ).toEqual([
      "返信先: https://github.com/acme/web/pull/7#pullrequestreview-9001",
      "返信先: https://github.com/acme/web/pull/7#pullrequestreview-9002",
    ]);
  });
});

describe("the answers that are too long for one comment", () => {
  const long = (id: string, index: number): SeededEntry => ({
    id,
    kind: "review_finding",
    reply: { kind: "answer", body: `${id} ${"a".repeat(9_000)}` },
    finding: { path: null, line: null, review: "r1", index, title: id },
  });

  test("are split in the order of the report, and each finding keeps the comment it was written in", async () => {
    const { post, comments } = setUp();
    seed({
      entries: [0, 1, 2, 3, 4, 5, 6, 7].map((index) =>
        long(`g${index}`, index),
      ),
    });

    await post();

    expect([comments.length, records().map((record) => record[4])]).toEqual([
      2,
      [
        "IC_posted_1",
        "IC_posted_1",
        "IC_posted_1",
        "IC_posted_1",
        "IC_posted_1",
        "IC_posted_1",
        "IC_posted_2",
        "IC_posted_2",
      ],
    ]);
  });
});
