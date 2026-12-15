import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { GithubComments } from "@/server/application/ports/github-comments";
import type { ResolveAnswer } from "@/server/application/ports/github-replies";
import {
  MAX_WRITES_PER_ROUND,
  WRITE_PAUSE_MS,
} from "@/server/application/post-github-replies";
import {
  createResolveSettledReviewThreads,
  type ResolveRound,
} from "@/server/application/resolve-settled-review-threads";
import {
  DEFAULT_FACTORY_SETTINGS,
  type FactorySettings,
} from "@/server/domain/factory-settings";
import {
  MAX_POST_ATTEMPTS,
  POST_RETRY_DELAY_MS,
} from "@/server/domain/github-reply";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import { REVIEW_POST_WINDOW_MS } from "@/server/domain/review-post";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  BASE,
  type SeededRereview,
  seedRereview,
} from "@/server/infrastructure/db/review-thread-resolve.test-support";
import { createSqliteReviewPostStore } from "@/server/infrastructure/db/sqlite-review-post-store";
import { createSqliteReviewThreadResolveStore } from "@/server/infrastructure/db/sqlite-review-thread-resolve-store";

// 再レビューが片づいたと判断した前の指摘のスレッドを、解決するユースケースのテスト。
// 投稿の見張りの回の中から呼ばれることは、`post-pull-request-reviews.medium.test.ts` が確かめる。

const START = new Date(BASE.getTime() + 60 * 60 * 1000);

let db: AppDatabase;
let now: Date;

beforeEach(() => {
  db = openDatabase(":memory:");
  now = START;
});

afterEach(() => {
  db.$client.close();
});

type PullRequestAnswer = Awaited<ReturnType<GithubComments["readPullRequest"]>>;

type Thread = {
  readonly resolved: boolean;
  /** スレッドに、ログインしているユーザー以外の書き手がいるか。 */
  readonly others?: boolean;
  /** スレッドの最初のコメント。省くと、そのコメント自身。 */
  readonly rootId?: string;
};

type Config = {
  // 読んだ PR に載る、スレッドの最初のコメントごとの、スレッド。
  threads: Record<string, Thread>;
  truncated: boolean;
  pullRequestId: string;
  pullRequestHead: string;
  /** 読み出しの答え。省くと、`threads` から作る。 */
  read: (() => PullRequestAnswer) | undefined;
  resolve: (threadId: string) => ResolveAnswer;
  settings: FactorySettings;
};

function setUp(overrides: Partial<Config> = {}) {
  const config: Config = {
    threads: { "comment-0": { resolved: false } },
    truncated: false,
    pullRequestId: "PR_1",
    pullRequestHead: "f".repeat(40),
    read: undefined,
    resolve: () => ({ ok: true }),
    settings: { ...DEFAULT_FACTORY_SETTINGS, pullRequestReview: true },
    ...overrides,
  };
  const events: string[] = [];
  const logs: string[] = [];
  const pauses: number[] = [];
  const run = createResolveSettledReviewThreads({
    settings: { get: () => config.settings },
    store: createSqliteReviewThreadResolveStore(db),
    comments: {
      readPullRequest: async (): Promise<PullRequestAnswer> => {
        events.push("read");
        if (config.read !== undefined) return config.read();
        return {
          ok: true,
          value: {
            viewerId: "U_me",
            pullRequest: {
              id: config.pullRequestId,
              author: { kind: "user", id: "U_other" },
              headSha: config.pullRequestHead,
              state: "OPEN",
            },
            comments: Object.entries(config.threads).map(
              ([nodeId, thread]) => ({
                kind: "review_comment",
                id: nodeId,
                databaseId: 1,
                createdAt: BASE,
                updatedAt: BASE,
                lastEditedAt: null,
                author: { kind: "user", id: "U_me" },
                editor: null,
                state: "SUBMITTED",
                isMinimized: false,
                createdViaEmail: false,
                thread: {
                  id: `THREAD_${nodeId}`,
                  rootId: thread.rootId ?? nodeId,
                  resolved: thread.resolved,
                  authors: [
                    { kind: "user", id: "U_me" },
                    ...(thread.others === true
                      ? [{ kind: "user" as const, id: "U_other" }]
                      : []),
                  ],
                },
              }),
            ),
            truncated: config.truncated,
          },
        };
      },
    },
    replies: {
      resolveThread: async (input) => {
        events.push(`resolve ${input.threadId}`);
        return config.resolve(input.threadId);
      },
    },
    clock: { now: () => now },
    pause: async (ms) => {
      pauses.push(ms);
    },
    log: (message) => logs.push(message),
  });
  const round = (overrides: Partial<ResolveRound> = {}) => {
    const state: ResolveRound = {
      writes: 0,
      onlyRequested: false,
      ...overrides,
    };
    return { state, next: run(state) };
  };
  return { config, run: round, events, logs, pauses };
}

function seed(options: SeededRereview = {}) {
  seedRereview(db, options);
}

function after(ms: number) {
  now = new Date(now.getTime() + ms);
}

function records(): unknown[][] {
  return db.values(
    sql`SELECT finding_index, state, reason, attempts, updated_at FROM pull_request_review_thread_resolves ORDER BY finding_index`,
  );
}

type Verdict = NonNullable<
  ReviewReport["previous"]
>["verdicts"][number]["verdict"];

const WITH_VERDICT = (verdict: Verdict): Partial<ReviewReport> => ({
  previous: {
    reviewId: "review-1",
    verdicts: [{ index: 0, verdict }],
  },
});

describe("the thread of a finding that the re-review judged settled", () => {
  test("is resolved", async () => {
    const { run, events } = setUp();
    seed();

    await run().next;

    expect(events).toEqual(["read", "resolve THREAD_comment-0"]);
  });

  test("is recorded as resolved by the factory, with the time", async () => {
    const { run } = setUp();
    seed();

    await run().next;

    expect(records()).toEqual([[0, "resolved", null, 0, START.getTime()]]);
  });

  test("is logged", async () => {
    const { run, logs } = setUp();
    seed();

    await run().next;

    expect(logs).toEqual([
      "Resolved a thread of the previous review on acme/blog#7",
    ]);
  });

  test.each(["fixed", "answered", "withdrawn", "decline_accepted"] as const)(
    "is resolved for the verdict %s",
    async (verdict) => {
      const { run, events } = setUp();
      seed({ report: WITH_VERDICT(verdict) });

      await run().next;

      expect(events).toContain("resolve THREAD_comment-0");
    },
  );

  test.each(["not_fixed", "decline_rejected"] as const)(
    "is left open for the verdict %s",
    async (verdict) => {
      const { run, events } = setUp();
      seed({ report: WITH_VERDICT(verdict) });

      await run().next;

      expect(events).toEqual([]);
    },
  );

  test("is left open for a finding without a verdict", async () => {
    const { run, events } = setUp();
    seed({ report: { previous: { reviewId: "review-1", verdicts: [] } } });

    await run().next;

    expect(events).toEqual([]);
  });

  test("is resolved even when a person replied in it", async () => {
    const { run, events } = setUp({
      threads: { "comment-0": { resolved: false, others: true } },
    });
    seed();

    await run().next;

    expect(events).toEqual(["read", "resolve THREAD_comment-0"]);
  });

  test("is resolved even when the head of the pull request moved after the review", async () => {
    const { run, events } = setUp({ pullRequestHead: "c".repeat(40) });
    seed();

    await run().next;

    expect(events).toContain("resolve THREAD_comment-0");
  });

  test("is resolved together with the other settled findings, in one read of the pull request", async () => {
    const { run, events } = setUp({
      threads: {
        "comment-0": { resolved: false },
        "comment-1": { resolved: false },
      },
    });
    seed({
      report: {
        previous: {
          reviewId: "review-1",
          verdicts: [
            { index: 0, verdict: "fixed" },
            { index: 1, verdict: "withdrawn" },
          ],
        },
      },
    });

    await run().next;

    expect(events).toEqual([
      "read",
      "resolve THREAD_comment-0",
      "resolve THREAD_comment-1",
    ]);
  });

  test("does not touch the thread of a finding that has no verdict, next to a settled one", async () => {
    const { run, events } = setUp({
      threads: {
        "comment-0": { resolved: false },
        "comment-1": { resolved: false },
      },
    });
    seed();

    await run().next;

    expect(events).not.toContain("resolve THREAD_comment-1");
  });
});

describe("the conditions to resolve", () => {
  test("a re-review that was not given the previous result resolves nothing, and reads nothing", async () => {
    const { run, events } = setUp();
    seed({ report: { previous: null } });

    await run().next;

    expect(events).toEqual([]);
  });

  test("a report that stopped resolves nothing", async () => {
    const { run, events } = setUp();
    seed({ report: { outcome: "stopped", stopReason: "Unsafe." } });

    await run().next;

    expect(events).toEqual([]);
  });

  test("a report that has no structure resolves nothing", async () => {
    const { run, events } = setUp();
    seed({ report: { unstructured: true } });

    await run().next;

    expect(events).toEqual([]);
  });

  test("a finding that no inline comment of the previous review is tied to resolves nothing", async () => {
    const { run, events } = setUp();
    seed({ comments: [{ nodeId: "comment-0", index: null }] });

    await run().next;

    expect(events).toEqual([]);
  });

  test("a draft that was not sent resolves nothing", async () => {
    const { run, events } = setUp();
    seed({ postState: "posted_draft" });

    await run().next;

    expect(events).toEqual([]);
  });

  test("a review that was not posted resolves nothing", async () => {
    const { run, events } = setUp();
    seed({ postState: "held" });

    await run().next;

    expect(events).toEqual([]);
  });

  test("a draft resolves after the person sent it", async () => {
    const { run, events } = setUp();
    seed({ postState: "posted_draft" });
    await run().next;

    createSqliteReviewPostStore(db).markDraftSubmitted("post-2", now);
    await run().next;

    expect(events).toEqual(["read", "resolve THREAD_comment-0"]);
  });

  test("a thread that is resolved already is recorded as resolved, without a call", async () => {
    const { run, events } = setUp({
      threads: { "comment-0": { resolved: true } },
    });
    seed();

    await run().next;

    expect([events, records()]).toEqual([
      ["read"],
      [[0, "resolved", "already_resolved", 0, START.getTime()]],
    ]);
  });

  test("a review that was sent more than the window ago resolves nothing", async () => {
    const { run, events } = setUp();
    seed();
    now = new Date(BASE.getTime() + REVIEW_POST_WINDOW_MS + 1);

    await run().next;

    expect(events).toEqual([]);
  });

  test("a review that was sent exactly the window ago still resolves", async () => {
    const { run, events } = setUp();
    seed();
    now = new Date(BASE.getTime() + REVIEW_POST_WINDOW_MS);

    await run().next;

    expect(events).toContain("resolve THREAD_comment-0");
  });

  test("the setting of the review being off resolves nothing, and reads nothing", async () => {
    const { run, events } = setUp({
      settings: { ...DEFAULT_FACTORY_SETTINGS, pullRequestReview: false },
    });
    seed();

    await run().next;

    expect(events).toEqual([]);
  });

  test("the setting being switched off while it reads resolves nothing", async () => {
    const { run, events, config } = setUp();
    config.read = () => {
      config.settings = { ...config.settings, pullRequestReview: false };
      return {
        ok: true,
        value: {
          viewerId: "U_me",
          pullRequest: {
            id: "PR_1",
            author: { kind: "user", id: "U_me" },
            headSha: "f".repeat(40),
            state: "OPEN",
          },
          comments: [
            {
              kind: "review_comment",
              id: "comment-0",
              databaseId: 1,
              createdAt: BASE,
              updatedAt: BASE,
              lastEditedAt: null,
              author: { kind: "user", id: "U_me" },
              editor: null,
              state: "SUBMITTED",
              isMinimized: false,
              createdViaEmail: false,
              thread: {
                id: "THREAD_comment-0",
                rootId: "comment-0",
                resolved: false,
                authors: [{ kind: "user", id: "U_me" }],
              },
            },
          ],
          truncated: false,
        },
      };
    };
    seed();

    await run().next;

    expect(events).toEqual(["read"]);
  });

  test("a thread that was started by a comment of a person is not resolved", async () => {
    const { run, events } = setUp({
      threads: { "comment-0": { resolved: false, rootId: "comment-9" } },
    });
    seed();

    await run().next;

    expect(events).toEqual(["read"]);
  });

  test("while the posting is off, only a re-review that a person asked to post resolves", async () => {
    const { run, events } = setUp();
    seed();

    await run({ onlyRequested: true }).next;

    expect(events).toEqual([]);
  });

  test("while the posting is off, a re-review that a person asked to post resolves", async () => {
    const { run, events } = setUp();
    seed({ requestedAt: BASE });

    await run({ onlyRequested: true }).next;

    expect(events).toContain("resolve THREAD_comment-0");
  });
});

describe("a thread that cannot be found", () => {
  test("is recorded as gone when the whole pull request was read", async () => {
    const { run, events } = setUp({ threads: {} });
    seed();

    await run().next;

    expect([events, records()]).toEqual([
      ["read"],
      [[0, "resolved", "thread_gone", 0, START.getTime()]],
    ]);
  });

  test("is left for the next round when the pull request was not read through", async () => {
    const { run, events } = setUp({ threads: {}, truncated: true });
    seed();

    await run().next;

    expect([events, records()]).toEqual([["read"], []]);
  });

  test("is found in a later round", async () => {
    const { run, config, events } = setUp({ threads: {}, truncated: true });
    seed();
    await run().next;

    config.threads = { "comment-0": { resolved: false } };
    await run().next;

    expect(events.at(-1)).toBe("resolve THREAD_comment-0");
  });

  test("is skipped when GitHub does not return the pull request", async () => {
    const { run, events } = setUp({
      read: () => ({ ok: true, value: null }),
    });
    seed();

    await run().next;

    expect([events, records()]).toEqual([
      ["read"],
      [[0, "skipped", "pull_request_unreadable", 0, START.getTime()]],
    ]);
  });

  test("is skipped when GitHub returns another pull request", async () => {
    const { run, events } = setUp({ pullRequestId: "PR_other" });
    seed();

    await run().next;

    expect([events, records().map((row) => row[2])]).toEqual([
      ["read"],
      ["pull_request_unreadable"],
    ]);
  });

  test("is left for the next round when the pull request cannot be read", async () => {
    const { run, events, logs } = setUp({
      read: () => ({ ok: false, failure: "gh_unexpected" }),
    });
    seed();

    await run().next;

    expect([events, records(), logs]).toEqual([
      ["read"],
      [],
      [
        "Could not read the pull request acme/blog#7 to resolve the threads of the previous review (gh_unexpected)",
      ],
    ]);
  });

  test("ends the round when the pull request cannot be read because of a rate limit", async () => {
    const { run } = setUp({
      read: () => ({ ok: false, failure: "gh_rate_limited" }),
    });
    seed();

    expect(await run().next).toBe("backoff");
  });

  test("does not fail the round when reading the pull request throws, and says so without the text of the error", async () => {
    const { run, logs } = setUp({
      read: () => {
        throw new Error("boom with a body");
      },
    });
    seed();

    expect([await run().next, logs]).toEqual([
      "go",
      [
        "Failed to resolve the threads of the previous review on acme/blog#7; going on with the next pull request",
      ],
    ]);
  });

  test("goes on after a pull request that cannot be read otherwise", async () => {
    const { run } = setUp({
      read: () => ({ ok: false, failure: "gh_unexpected" }),
    });
    seed();

    expect(await run().next).toBe("go");
  });
});

describe("a resolve that failed", () => {
  test("is recorded as gone when GitHub says that the thread is gone, and not tried again", async () => {
    const { run, events } = setUp({
      resolve: () => ({ ok: false, outcome: "gone" }),
    });
    seed();
    await run().next;
    after(POST_RETRY_DELAY_MS);

    await run().next;

    expect([
      events.filter((event) => event.startsWith("resolve")).length,
      records(),
    ]).toEqual([1, [[0, "resolved", "thread_gone", 0, START.getTime()]]]);
  });

  test("does not fail the round", async () => {
    const { run } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();

    expect(await run().next).toBe("go");
  });

  test("is recorded as refused, with one attempt", async () => {
    const { run } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();

    await run().next;

    expect(records()).toEqual([[0, "failed", "rejected", 1, START.getTime()]]);
  });

  test("is logged, without the text of GitHub", async () => {
    const { run, logs } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();

    await run().next;

    expect(logs).toEqual([
      "Could not resolve a thread of the previous review on acme/blog#7: rejected",
    ]);
  });

  test("is not tried again before the wait", async () => {
    const { run, events } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    await run().next;
    after(POST_RETRY_DELAY_MS - 1);

    await run().next;

    expect(events.filter((e) => e.startsWith("resolve"))).toHaveLength(1);
  });

  test("is tried again after the wait", async () => {
    const { run, config, events } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    await run().next;
    config.resolve = () => ({ ok: true });
    after(POST_RETRY_DELAY_MS);

    await run().next;

    expect([
      events.filter((e) => e.startsWith("resolve")).length,
      records(),
    ]).toEqual([
      2,
      [[0, "resolved", null, 1, START.getTime() + POST_RETRY_DELAY_MS]],
    ]);
  });

  test("is given up after the attempts of the policy", async () => {
    const { run, events } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    for (let attempt = 0; attempt < MAX_POST_ATTEMPTS + 2; attempt += 1) {
      await run().next;
      after(POST_RETRY_DELAY_MS);
    }

    expect([
      events.filter((e) => e.startsWith("resolve")).length,
      records().map((row) => row[3]),
    ]).toEqual([MAX_POST_ATTEMPTS, [MAX_POST_ATTEMPTS]]);
  });

  test("is recorded as unknown when GitHub gave no clear answer, and tried again", async () => {
    const { run, config } = setUp({
      resolve: () => ({ ok: false, outcome: "unknown" }),
    });
    seed();
    await run().next;
    config.resolve = () => ({ ok: true });
    after(POST_RETRY_DELAY_MS);

    await run().next;

    expect(records().map((row) => [row[1], row[2], row[3]])).toEqual([
      ["resolved", null, 1],
    ]);
  });

  test("is recorded as resolved by the factory when the thread turned out resolved after an unknown answer", async () => {
    const { run, config, events } = setUp({
      resolve: () => ({ ok: false, outcome: "unknown" }),
    });
    seed();
    await run().next;
    config.threads = { "comment-0": { resolved: true } };
    after(POST_RETRY_DELAY_MS);

    await run().next;

    expect([
      events.filter((e) => e.startsWith("resolve")).length,
      records().map((row) => [row[1], row[2]]),
    ]).toEqual([1, [["resolved", null]]]);
  });

  test("is recorded as resolved before, when the thread turned out resolved after a refusal", async () => {
    const { run, config } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    await run().next;
    config.threads = { "comment-0": { resolved: true } };
    after(POST_RETRY_DELAY_MS);

    await run().next;

    expect(records().map((row) => [row[1], row[2]])).toEqual([
      ["resolved", "already_resolved"],
    ]);
  });

  test("ends the round for a rate limit, and does not count it as an attempt", async () => {
    const { run, logs } = setUp({
      resolve: () => ({ ok: false, outcome: "rate_limited" }),
    });
    seed();

    const next = await run().next;

    expect([next, records().map((row) => [row[2], row[3]]), logs]).toEqual([
      "backoff",
      [["rate_limited", 0]],
      [
        "Stopped posting to GitHub for a while: a rate limit on resolving a thread of the previous review on acme/blog#7",
      ],
    ]);
  });

  test("is tried again after a rate limit, without a limit of attempts", async () => {
    const { run, config, events } = setUp({
      resolve: () => ({ ok: false, outcome: "rate_limited" }),
    });
    seed();
    for (let attempt = 0; attempt < MAX_POST_ATTEMPTS + 1; attempt += 1) {
      await run().next;
      after(POST_RETRY_DELAY_MS);
    }
    config.resolve = () => ({ ok: true });

    await run().next;

    expect([
      events.filter((e) => e.startsWith("resolve")).length,
      records().map((row) => row[1]),
    ]).toEqual([MAX_POST_ATTEMPTS + 2, ["resolved"]]);
  });
});

describe("a stored row that is not valid", () => {
  test("is left out, and the log says which review", async () => {
    const { run, logs, events } = setUp({
      resolve: () => ({ ok: false, outcome: "rejected" }),
    });
    seed();
    await run().next;
    db.run(sql`UPDATE pull_request_review_thread_resolves SET state = 'odd'`);
    after(POST_RETRY_DELAY_MS);
    logs.length = 0;

    await run().next;

    expect([
      events.filter((e) => e.startsWith("resolve")).length,
      logs,
    ]).toEqual([
      1,
      [
        "Left out the review review-2 from resolving threads: a stored row is not valid",
      ],
    ]);
  });
});

describe("a round", () => {
  test("does not resolve the same thread twice after it was recorded", async () => {
    const { run, events } = setUp();
    seed();
    await run().next;

    await run().next;

    expect(events.filter((e) => e.startsWith("resolve"))).toHaveLength(1);
  });

  test("goes on after the server stopped before the result was written, without a second call", async () => {
    const { run, config, events } = setUp();
    seed();
    // 解決は、GitHub に届いたが、記録を書く前にサーバーが止まった。次の回には、解決済みのスレッドが見える。
    config.threads = { "comment-0": { resolved: true } };

    await run().next;

    expect(events).toEqual(["read"]);
  });

  test("counts the writes of the round", async () => {
    const { run } = setUp();
    seed();

    const { state, next } = run();
    await next;

    expect(state.writes).toBe(1);
  });

  test("puts a pause between two writes of the round", async () => {
    const { run, pauses } = setUp({
      threads: {
        "comment-0": { resolved: false },
        "comment-1": { resolved: false },
      },
    });
    seed({
      report: {
        previous: {
          reviewId: "review-1",
          verdicts: [
            { index: 0, verdict: "fixed" },
            { index: 1, verdict: "fixed" },
          ],
        },
      },
    });

    await run().next;

    expect(pauses).toEqual([WRITE_PAUSE_MS]);
  });

  test("puts a pause after the writes that other steps of the round did", async () => {
    const { run, pauses } = setUp();
    seed();

    await run({ writes: 1 }).next;

    expect(pauses).toEqual([WRITE_PAUSE_MS]);
  });

  test("ends the round when the limit of writes was reached", async () => {
    const { run, events } = setUp();
    seed();

    const next = await run({ writes: MAX_WRITES_PER_ROUND }).next;

    expect([next, events]).toEqual(["full", ["read"]]);
  });

  test("leaves the thread for the next round when the limit of writes was reached", async () => {
    const { run } = setUp();
    seed();
    await run({ writes: MAX_WRITES_PER_ROUND }).next;

    expect(records()).toEqual([]);
  });
});
