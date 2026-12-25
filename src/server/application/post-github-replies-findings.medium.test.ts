import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import {
  MAX_WRITES_PER_ROUND,
  WRITE_PAUSE_MS,
} from "@/server/application/github-write-round";
import type { GithubComments } from "@/server/application/ports/github-comments";
import type {
  ResolveAnswer,
  WriteAnswer,
} from "@/server/application/ports/github-replies";
import type { LeakScanResult } from "@/server/application/ports/leak-scanner";
import { createPostGithubReplies } from "@/server/application/post-github-replies";
import { limitedReplyBody } from "@/server/domain/change-request";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import type { PrTextLeakFinding } from "@/server/domain/leak-findings";
import {
  MAX_POST_ATTEMPTS,
  POST_RETRY_DELAY_MS,
} from "@/server/domain/post-attempt";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  findingCommentId,
  FINISHED_AT,
  PUSHED_SHA,
  type SeededEntry,
  seedReplyRequest,
} from "@/server/infrastructure/db/reply-request.test-support";
import { createSqliteReplyPostStore } from "@/server/infrastructure/db/sqlite-reply-post-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { createPostTextPreparer } from "@/server/infrastructure/markdown/post-text-preparer";

// ファクトリーのレビューの指摘への返信と、返信したスレッドの解決のテスト。
// 返信の投稿の全体の決まりは、`post-github-replies.medium.test.ts` が確かめる。

const START = new Date(FINISHED_AT.getTime() + 60_000);
const OTHER_SHA = "f".repeat(40);

let db: AppDatabase;
let now: Date;

beforeEach(() => {
  db = openTestDatabase();
  now = START;
});

afterEach(() => {
  db.$client.close();
});

type PullRequestAnswer = Awaited<ReturnType<GithubComments["readPullRequest"]>>;
type HeadAnswer = Awaited<ReturnType<GithubComments["readPullRequestHead"]>>;

type Config = {
  // 読んだ PR に載る、返信先のスレッドの、解決済みか。キーは、指摘の中身の ID。スレッドを持たない指摘は、ここに載せない。
  threads: Readonly<
    Record<
      string,
      {
        readonly resolved: boolean;
        /** スレッドに、ログインしているユーザー以外の書き手がいるか。 */
        readonly others?: boolean;
        /** スレッドの最初のコメント。省くと、指摘の行のコメント。 */
        readonly rootId?: string;
      }
    >
  >;
  // コメントを読み切れなかったか。
  truncated: boolean;
  pullRequestState: string;
  pullRequestHead: string;
  // 書き込みの直前に、PR の印を読むたびに呼ぶ。
  head: () => HeadAnswer;
  write: (threadId: string) => WriteAnswer;
  resolve: (threadId: string) => ResolveAnswer;
  leak: LeakScanResult<PrTextLeakFinding>;
  settings: FactorySettings;
};

function headOf(overrides: { state?: string; headSha?: string } = {}) {
  return {
    ok: true,
    value: {
      id: "PR_node",
      state: overrides.state ?? "OPEN",
      headSha: overrides.headSha ?? PUSHED_SHA,
    },
  } satisfies HeadAnswer;
}

function setUp(overrides: Partial<Config> = {}) {
  const config: Config = {
    threads: { f1: { resolved: false } },
    truncated: false,
    pullRequestState: "OPEN",
    pullRequestHead: PUSHED_SHA,
    head: () => headOf(),
    write: () => ({
      ok: true,
      comment: {
        nodeId: `POSTED_${events.length}`,
        url: "https://github.com/acme/web/pull/7#discussion_r1",
      },
    }),
    resolve: () => ({ ok: true }),
    leak: { kind: "clean" },
    settings: {
      ...DEFAULT_FACTORY_SETTINGS,
      pullRequestReview: true,
      pullRequestReviewPosting: true,
    },
    ...overrides,
  };
  // 呼ばれた順の記録。返信は `reply`、解決は `resolve` で始める。
  const events: string[] = [];
  const bodies: string[] = [];
  const pauses: number[] = [];
  const logs: string[] = [];
  let nextId = 0;
  const store = createSqliteReplyPostStore(db);
  store.enabledAt(new Date(FINISHED_AT.getTime() - 3_600_000));
  const post = createPostGithubReplies({
    onFailure: () => {},
    settings: { get: () => config.settings },
    store,
    comments: {
      readPullRequest: async (): Promise<PullRequestAnswer> => ({
        ok: true,
        value: {
          viewerId: "U_me",
          pullRequest: {
            id: "PR_node",
            author: { kind: "user", id: "U_me" },
            headSha: config.pullRequestHead,
            state: config.pullRequestState,
          },
          comments: Object.entries(config.threads).map(([entryId, thread]) => ({
            kind: "review_comment",
            id: findingCommentId(entryId),
            databaseId: 1,
            createdAt: START,
            updatedAt: START,
            lastEditedAt: null,
            author: { kind: "user", id: "U_me" },
            editor: null,
            state: "SUBMITTED",
            isMinimized: false,
            createdViaEmail: false,
            thread: {
              id: `THREAD_${entryId}`,
              rootId: thread.rootId ?? findingCommentId(entryId),
              resolved: thread.resolved,
              authors: [
                { kind: "user", id: "U_me" },
                ...(thread.others === true
                  ? [{ kind: "user" as const, id: "U_other" }]
                  : []),
              ],
            },
          })),
          truncated: config.truncated,
        },
      }),
      readPullRequestHead: async () => config.head(),
    },
    replies: {
      replyToThread: async (input) => {
        events.push(`reply ${input.threadId}`);
        bodies.push(input.body);
        return config.write(input.threadId);
      },
      commentOnPullRequest: async () => {
        events.push("comment");
        return {
          ok: true,
          comment: {
            nodeId: `IC_posted_${events.length}`,
            url: "https://github.com/acme/web/pull/7#issuecomment-1",
          },
        };
      },
      hideReview: async () => ({ ok: true }),
      resolveThread: async (input) => {
        events.push(`resolve ${input.threadId}`);
        return config.resolve(input.threadId);
      },
    },
    leaks: { scanText: async () => config.leak },
    runs: createSqliteRunRepository(db),
    local: { folders: [], userName: "alice" },
    markdown: createPostTextPreparer(),
    clock: { now: () => now },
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
  return { config, post, events, bodies, pauses, logs };
}

const FIX: SeededEntry = {
  id: "f1",
  kind: "review_finding",
  reply: { kind: "fix", body: "キャッシュの読み込みを1回にしました。" },
  finding: {},
};

function seed(options: Partial<Parameters<typeof seedReplyRequest>[1]> = {}) {
  return seedReplyRequest(db, { item: "item-1", entries: [FIX], ...options });
}

function after(ms: number) {
  now = new Date(now.getTime() + ms);
}

function replyRecords(): unknown[][] {
  return db.values(
    sql`SELECT entry_id, state, reason, attempts FROM github_posts ORDER BY id`,
  );
}

function resolveRecords(): unknown[][] {
  return db.values(
    sql`SELECT entry_id, resolve_state, resolve_reason, resolve_attempts FROM github_posts ORDER BY id`,
  );
}

describe("the reply to a finding", () => {
  test("goes into the thread of the inline comment of the finding, in the frame of a fix", async () => {
    const { post, bodies } = setUp();
    seed();

    await post();

    expect(bodies).toEqual([
      `<!-- afk-factory -->\n**✅ 対応しました** ― ${PUSHED_SHA}\n\nキャッシュの読み込みを1回にしました。\n\n<sub>AFK Factory による自動の返信です</sub>`,
    ]);
  });

  test("records that it was posted", async () => {
    const { post } = setUp();
    seed();

    await post();

    expect(replyRecords()).toEqual([["f1", "posted", null, 1]]);
  });

  test("writes the posted reply on the ledger so that the receipt never takes it", async () => {
    const { post } = setUp();
    seed();

    await post();

    expect(
      db.values(
        sql`SELECT kind, github_node_id, disposition FROM github_comments`,
      ),
    ).toEqual([["review_comment", "POSTED_1", "factory_posted"]]);
  });

  test("is found by the ID of the comment, and the other threads are left alone", async () => {
    const { post, events } = setUp({
      threads: { f1: { resolved: false }, other: { resolved: false } },
    });
    seed();

    await post();

    expect(events[0]).toBe("reply THREAD_f1");
  });

  test("is not written without a link to the comment", async () => {
    const { post, bodies } = setUp();
    seed();

    await post();

    expect(bodies[0]).not.toContain("返信先:");
  });

  test("is not written in a quote", async () => {
    const { post, bodies } = setUp();
    seed();

    await post();

    expect(bodies[0]?.split("\n").some((line) => line.startsWith(">"))).toBe(
      false,
    );
  });

  test("goes through the gate of the secret values", async () => {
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

    expect([events, replyRecords()]).toEqual([
      [],
      [["f1", "held", "leak_found", 0]],
    ]);
  });

  test("is left unresolved when it was held", async () => {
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

    expect(events.filter((event) => event.startsWith("resolve"))).toEqual([]);
  });

  test("answers with the reason of a decline and leaves the thread open", async () => {
    const { post, events } = setUp();
    seed({
      entries: [
        {
          ...FIX,
          reply: { kind: "decline", body: "この変更は範囲外です。" },
        },
      ],
    });

    await post();

    expect(events).toEqual(["reply THREAD_f1"]);
  });

  test("says that no reply was written at a limit of the run, and leaves the thread open", async () => {
    const { post, events, bodies } = setUp();
    const body = limitedReplyBody("budget_exceeded");
    seed({ entries: [{ ...FIX, reply: { kind: "fix", body } }] });

    await post();

    expect([events, bodies]).toEqual([
      ["reply THREAD_f1"],
      [
        `<!-- afk-factory -->\n**⚠️ 返事を書けませんでした** ― ${PUSHED_SHA}\n\n${body}\n\n<sub>AFK Factory による自動の返信です</sub>`,
      ],
    ]);
  });

  test("answers a question and leaves the thread open", async () => {
    const { post, events } = setUp();
    seed({
      entries: [
        { ...FIX, reply: { kind: "answer", body: "理由は次のとおりです。" } },
      ],
    });

    await post();

    expect(events).toEqual(["reply THREAD_f1"]);
  });

  test("writes the line of a decline in the frame", async () => {
    const { post, bodies } = setUp();
    seed({
      entries: [
        {
          ...FIX,
          reply: { kind: "decline", body: "この変更は範囲外です。" },
        },
      ],
    });

    await post();

    expect(bodies[0]).toBe(
      "<!-- afk-factory -->\n**↩️ 対応を見送りました**\n\nこの変更は範囲外です。\n\n<sub>AFK Factory による自動の返信です</sub>",
    );
  });

  test("is not written for a fix that pushed no commit", async () => {
    const { post, events } = setUp();
    seed({ pushedSha: null });

    await post();

    expect([events, replyRecords()]).toEqual([
      [],
      [["f1", "skipped", "no_pushed_commit", 0]],
    ]);
  });

  test("is not written when the run did not succeed", async () => {
    const { post, events } = setUp();
    seed({ result: "failed" });

    await post();

    expect([events, replyRecords()]).toEqual([[], []]);
  });

  test("is not written when the run was canceled", async () => {
    const { post, events } = setUp();
    seed({ result: "canceled" });

    await post();

    expect([events, replyRecords()]).toEqual([[], []]);
  });

  test("is not written for a finding that the run has not answered yet", async () => {
    const { post, events } = setUp();
    seed({ entries: [{ ...FIX, reply: null }] });

    await post();

    expect(events).toEqual([]);
  });

  test("is written into the conversation, and not into a thread, for a finding on the whole pull request", async () => {
    const { post, events } = setUp({ threads: {} });
    seed({
      entries: [{ ...FIX, finding: { path: null, line: null } }],
    });

    await post();

    // PR 全体への指摘は、スレッドを持たない。決まりは、`post-github-replies-body-findings.medium.test.ts` が確かめる。
    expect(events).toEqual(["comment"]);
  });

  test("is recorded as skipped when the review kept no way to find the comment", async () => {
    const { post, events } = setUp();
    seed({ entries: [{ ...FIX, finding: { thread: "old" } }] });

    await post();

    expect([events, replyRecords()]).toEqual([
      [],
      [["f1", "skipped", "no_thread", 0]],
    ]);
  });

  test("is recorded as skipped when the thread is not on the pull request", async () => {
    const { post, events } = setUp({ threads: {} });
    seed();

    await post();

    expect([events, replyRecords()]).toEqual([
      [],
      [["f1", "skipped", "no_thread", 0]],
    ]);
  });

  test("waits for a later round when the comments were not all read, so that the thread is not said to be gone", async () => {
    const { post, events } = setUp({ threads: {}, truncated: true });
    seed();

    await post();

    expect([events, replyRecords()]).toEqual([[], []]);
  });

  test("is recorded as skipped when the thread does not start with the comment of the finding", async () => {
    const { post, events } = setUp({
      threads: { f1: { resolved: false, rootId: "PRRC_other" } },
    });
    seed();

    await post();

    expect([events, replyRecords()]).toEqual([
      [],
      [["f1", "skipped", "no_thread", 0]],
    ]);
  });

  test("is not written while the review of the pull request is off", async () => {
    const { post, events } = setUp({
      settings: {
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: false,
        pullRequestReviewPosting: true,
      },
    });
    seed();

    await post();

    expect([events, replyRecords()]).toEqual([[], []]);
  });

  test("is not written while the posting of the review is off", async () => {
    const { post, events } = setUp({
      settings: {
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: true,
        pullRequestReviewPosting: false,
      },
    });
    seed();

    await post();

    expect([events, replyRecords()]).toEqual([[], []]);
  });

  test("is written while the posting of the review is off when the review was posted on the request of the user", async () => {
    const { post, events } = setUp({
      settings: {
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: true,
        pullRequestReviewPosting: false,
      },
    });
    seed({ entries: [{ ...FIX, finding: { requested: true } }] });

    await post();

    expect(events[0]).toBe("reply THREAD_f1");
  });

  test("is resolved while the posting of the review is off when the review was posted on the request of the user", async () => {
    const { post, events } = setUp({
      settings: {
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: true,
        pullRequestReviewPosting: false,
      },
    });
    seed({ entries: [{ ...FIX, finding: { requested: true } }] });

    await post();

    expect(events).toContain("resolve THREAD_f1");
  });

  test("is not written while the review of the pull request is off even when the review was posted on the request of the user", async () => {
    const { post, events } = setUp({
      settings: {
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: false,
        pullRequestReviewPosting: true,
      },
    });
    seed({ entries: [{ ...FIX, finding: { requested: true } }] });

    await post();

    expect([events, replyRecords()]).toEqual([[], []]);
  });

  test("is not written while the posting of the review is off when the review was posted while it was on", async () => {
    const { post, events } = setUp({
      settings: {
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: true,
        pullRequestReviewPosting: false,
      },
    });
    seed({ entries: [{ ...FIX, finding: { requested: false } }] });

    await post();

    expect([events, replyRecords()]).toEqual([[], []]);
  });

  test("is written after the settings are on again", async () => {
    const { post, events, config } = setUp({
      settings: {
        ...DEFAULT_FACTORY_SETTINGS,
        pullRequestReview: true,
        pullRequestReviewPosting: false,
      },
    });
    seed();
    await post();
    config.settings = { ...config.settings, pullRequestReviewPosting: true };

    await post();

    expect(events[0]).toBe("reply THREAD_f1");
  });

  test("is skipped when the pull request was closed", async () => {
    const { post, events } = setUp({ pullRequestState: "CLOSED" });
    seed();

    await post();

    expect([events, replyRecords()]).toEqual([
      [],
      [["f1", "skipped", "pull_request_closed", 0]],
    ]);
  });

  test("is skipped when the pull request was merged", async () => {
    const { post, events } = setUp({ pullRequestState: "MERGED" });
    seed();

    await post();

    expect([events, replyRecords()]).toEqual([
      [],
      [["f1", "skipped", "pull_request_merged", 0]],
    ]);
  });

  test("is skipped when the head is not the commit that the factory pushed last", async () => {
    const { post, events } = setUp({ pullRequestHead: OTHER_SHA });
    seed();

    await post();

    expect([events, replyRecords()]).toEqual([
      [],
      [["f1", "skipped", "head_changed", 0]],
    ]);
  });

  test("never fails the run when GitHub refuses it", async () => {
    const { post } = setUp({
      write: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();

    await post();

    expect(
      db.values(sql`SELECT result FROM runs WHERE id = 'revision-of-item-1'`),
    ).toEqual([["succeeded"]]);
  });

  test("is tried again after a refusal", async () => {
    const { post, config, events } = setUp({
      write: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    await post();
    config.write = () => ({
      ok: true,
      comment: {
        nodeId: "PRRC_posted",
        url: "https://github.com/acme/web/pull/7#discussion_r2",
      },
    });
    after(POST_RETRY_DELAY_MS);

    await post();

    expect(events.filter((event) => event.startsWith("reply"))).toHaveLength(2);
  });

  test("is not tried again when the outcome is unknown", async () => {
    const { post, events } = setUp({
      write: () => ({ ok: false, outcome: "unknown" }),
    });
    seed();
    await post();
    after(POST_RETRY_DELAY_MS);

    await post();

    expect(events).toEqual(["reply THREAD_f1"]);
  });
});

describe("the resolve of the thread", () => {
  test("is done after the reply of a fix that pushed a commit", async () => {
    const { post, events } = setUp();
    seed();

    await post();

    expect(events).toEqual(["reply THREAD_f1", "resolve THREAD_f1"]);
  });

  test("is recorded as resolved", async () => {
    const { post } = setUp();
    seed();

    await post();

    expect(resolveRecords()).toEqual([["f1", "resolved", null, 0]]);
  });

  test("is never done before the reply", async () => {
    const { post, events } = setUp({
      write: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();

    await post();

    expect(events).toEqual(["reply THREAD_f1"]);
  });

  test("is not tried for a decline", async () => {
    const { post } = setUp();
    seed({
      entries: [{ ...FIX, reply: { kind: "decline", body: "範囲外です。" } }],
    });

    await post();

    expect(resolveRecords()).toEqual([["f1", null, null, 0]]);
  });

  test("waits one pause after the reply, as for any two writes", async () => {
    const { post, pauses } = setUp();
    seed();

    await post();

    expect(pauses).toEqual([WRITE_PAUSE_MS]);
  });

  test("is left for the next round when the round has no write left", async () => {
    const { post, events } = setUp();
    seed({
      entries: [
        ...Array.from({ length: MAX_WRITES_PER_ROUND - 1 }, (_, i) => ({
          id: `c${i}`,
          kind: "issue_comment" as const,
        })),
        FIX,
      ],
    });

    await post();

    expect(events.filter((event) => event.startsWith("resolve"))).toEqual([]);
  });

  test("is done in the next round after the round ran out of writes", async () => {
    const { post, events } = setUp();
    seed({
      entries: [
        ...Array.from({ length: MAX_WRITES_PER_ROUND - 1 }, (_, i) => ({
          id: `c${i}`,
          kind: "issue_comment" as const,
        })),
        FIX,
      ],
    });
    await post();

    await post();

    expect(events.filter((event) => event.startsWith("resolve"))).toEqual([
      "resolve THREAD_f1",
    ]);
  });

  test("is written as done without a call when the thread is already resolved", async () => {
    const { post, events } = setUp({ threads: { f1: { resolved: true } } });
    seed();

    await post();

    expect([events, resolveRecords()]).toEqual([
      ["reply THREAD_f1"],
      [["f1", "resolved", "already_resolved", 0]],
    ]);
  });

  test("is written as done when GitHub says that the thread is gone", async () => {
    const { post } = setUp({
      resolve: () => ({ ok: false, outcome: "gone" }),
    });
    seed();

    await post();

    expect(resolveRecords()).toEqual([["f1", "resolved", "thread_gone", 0]]);
  });

  test("never fails the run when GitHub refuses it", async () => {
    const { post } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();

    await post();

    expect(
      db.values(sql`SELECT result FROM runs WHERE id = 'revision-of-item-1'`),
    ).toEqual([["succeeded"]]);
  });

  test("keeps the reply as posted when GitHub refuses the resolve", async () => {
    const { post } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();

    await post();

    expect(replyRecords()).toEqual([["f1", "posted", null, 1]]);
  });

  test("counts a refusal as an attempt", async () => {
    const { post } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();

    await post();

    expect(resolveRecords()).toEqual([["f1", "failed", "rejected", 1]]);
  });

  test("is tried again after the delay, without a second reply", async () => {
    const { post, config, events } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    await post();
    config.resolve = () => ({ ok: true });
    after(POST_RETRY_DELAY_MS);

    await post();

    expect(events).toEqual([
      "reply THREAD_f1",
      "resolve THREAD_f1",
      "resolve THREAD_f1",
    ]);
  });

  test("is recorded as resolved when the retry works", async () => {
    const { post, config } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    await post();
    config.resolve = () => ({ ok: true });
    after(POST_RETRY_DELAY_MS);

    await post();

    expect(resolveRecords()).toEqual([["f1", "resolved", null, 1]]);
  });

  test("waits for the delay before it tries again", async () => {
    const { post, events } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    await post();
    after(POST_RETRY_DELAY_MS - 1);

    await post();

    expect(events.filter((event) => event.startsWith("resolve"))).toHaveLength(
      1,
    );
  });

  test("gives up at the limit of attempts", async () => {
    const { post, events } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    for (let attempt = 0; attempt < MAX_POST_ATTEMPTS + 2; attempt += 1) {
      await post();
      after(POST_RETRY_DELAY_MS);
    }

    expect(events.filter((event) => event.startsWith("resolve"))).toHaveLength(
      MAX_POST_ATTEMPTS,
    );
  });

  test("is tried again when the outcome is unknown, since resolving twice changes nothing", async () => {
    const { post, config, events } = setUp({
      resolve: () => ({ ok: false, outcome: "unknown" }),
    });
    seed();
    await post();
    config.resolve = () => ({ ok: true });
    after(POST_RETRY_DELAY_MS);

    await post();

    expect(events.filter((event) => event.startsWith("resolve"))).toHaveLength(
      2,
    );
  });

  test("is recorded as unknown when the outcome is not known", async () => {
    const { post } = setUp({
      resolve: () => ({ ok: false, outcome: "unknown" }),
    });
    seed();

    await post();

    expect(resolveRecords()).toEqual([["f1", "failed", "unknown_outcome", 1]]);
  });

  test("ends the round on a rate limit, and does not count it as an attempt", async () => {
    const { post } = setUp({
      resolve: () => ({ ok: false, outcome: "rate_limited" }),
    });
    seed();

    await post();

    expect(resolveRecords()).toEqual([["f1", "failed", "rate_limited", 0]]);
  });

  test("stops posting for a while after a rate limit of the resolve", async () => {
    const { post, events } = setUp({
      threads: { f1: { resolved: false }, f2: { resolved: false } },
      resolve: () => ({ ok: false, outcome: "rate_limited" }),
    });
    seed();
    seed({ item: "item-2", entries: [{ ...FIX, id: "f2" }] });

    await post();

    expect(events.filter((event) => event.includes("THREAD_f2"))).toEqual([]);
  });

  test("is skipped for good when the pull request is closed in a later round, with the reply already posted", async () => {
    const { post, config } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    await post();
    config.pullRequestState = "CLOSED";
    after(POST_RETRY_DELAY_MS);

    await post();

    expect(resolveRecords()).toEqual([
      ["f1", "skipped", "pull_request_closed", 1],
    ]);
  });

  test("is skipped for good when the head moved in a later round, with the reply already posted", async () => {
    const { post, config } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    await post();
    config.pullRequestHead = OTHER_SHA;
    after(POST_RETRY_DELAY_MS);

    await post();

    expect(resolveRecords()).toEqual([["f1", "skipped", "head_changed", 1]]);
  });

  test("does not read the pull request again after it was skipped in the first check", async () => {
    const { post, config, events } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    await post();
    config.pullRequestState = "MERGED";
    after(POST_RETRY_DELAY_MS);
    await post();
    after(POST_RETRY_DELAY_MS);

    await post();

    expect(events.filter((event) => event.startsWith("resolve"))).toHaveLength(
      1,
    );
  });

  test("is skipped when someone else wrote in the thread, and the reply is still written", async () => {
    const { post, events } = setUp({
      threads: { f1: { resolved: false, others: true } },
    });
    seed();

    await post();

    expect([events, resolveRecords()]).toEqual([
      ["reply THREAD_f1"],
      [["f1", "skipped", "thread_has_replies", 0]],
    ]);
  });

  test("is skipped when the pull request was closed after the reply", async () => {
    let reads = 0;
    const { post } = setUp({
      head: () => {
        reads += 1;
        return reads === 1 ? headOf() : headOf({ state: "CLOSED" });
      },
    });
    seed();

    await post();

    expect([replyRecords(), resolveRecords()]).toEqual([
      [["f1", "posted", null, 1]],
      [["f1", "skipped", "pull_request_closed", 0]],
    ]);
  });

  test("is not tried again after it was skipped", async () => {
    let reads = 0;
    const { post, events } = setUp({
      head: () => {
        reads += 1;
        return reads === 1 ? headOf() : headOf({ headSha: OTHER_SHA });
      },
    });
    seed();
    await post();
    after(POST_RETRY_DELAY_MS);

    await post();

    expect(events.filter((event) => event.startsWith("resolve"))).toEqual([]);
  });

  test("is written as done when the thread is gone from the pull request", async () => {
    const { post, config } = setUp({
      write: () => ({ ok: true, comment: { nodeId: "PRRC_x", url: "" } }),
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    await post();
    config.threads = {};
    config.resolve = () => ({ ok: true });
    after(POST_RETRY_DELAY_MS);

    await post();

    expect(resolveRecords()).toEqual([["f1", "resolved", "thread_gone", 1]]);
  });

  test("waits for a later round when the comments were not all read and the thread is not seen", async () => {
    const { post, config, events } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    await post();
    config.threads = {};
    config.truncated = true;
    after(POST_RETRY_DELAY_MS);

    await post();

    expect(events.filter((event) => event.startsWith("resolve"))).toHaveLength(
      1,
    );
  });

  test("does not resolve the thread of a decline of a run that pushed no commit", async () => {
    const { post, events } = setUp();
    seed({
      pushedSha: null,
      entries: [{ ...FIX, reply: { kind: "decline", body: "範囲外です。" } }],
    });

    await post();

    expect(events).toEqual(["reply THREAD_f1"]);
  });
});

describe("a request of a GitHub comment and a finding", () => {
  test("posts both replies", async () => {
    const { post, events } = setUp();
    seed({
      entries: [
        {
          id: "c1",
          kind: "issue_comment",
          reply: { kind: "answer", body: "理由です。" },
        },
        FIX,
      ],
    });

    await post();

    expect(events).toEqual(["comment", "reply THREAD_f1", "resolve THREAD_f1"]);
  });

  test("writes the notice of a failed run for the GitHub comment only", async () => {
    const { post, events } = setUp();
    seed({
      result: "failed",
      entries: [{ id: "c1", kind: "issue_comment" }, FIX],
    });

    await post();

    expect([events, replyRecords()]).toEqual([
      ["comment"],
      [[null, "posted", null, 1]],
    ]);
  });
});
