import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import { MAX_REACTIONS_PER_ROUND } from "@/server/application/add-eyes-reactions";
import type { GithubComments } from "@/server/application/ports/github-comments";
import type {
  GithubReactions,
  ReactAnswer,
} from "@/server/application/ports/github-reactions";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  GithubReviewReplies,
  ReplyScan,
} from "@/server/application/ports/github-review-replies";
import { createStartPullRequestRereviews } from "@/server/application/start-pull-request-rereviews";
import type { GhFailure } from "@/server/domain/gh-failure";
import type { GithubCommentContent } from "@/server/domain/github-comment";
import { INTAKE_QUIET_PERIOD_MS } from "@/server/domain/github-comment";
import type { ReviewTrigger } from "@/server/domain/pull-request-review";
import { REREVIEW_LIMIT } from "@/server/domain/pull-request-review";
import {
  type ReplyMeta,
  REREVIEW_REPLIES_MAX,
} from "@/server/domain/review-reply";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";
import { createSqliteReviewPostStore } from "@/server/infrastructure/db/sqlite-review-post-store";
import { createSqliteReviewReplyStore } from "@/server/infrastructure/db/sqlite-review-reply-store";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { systemClock } from "@/server/infrastructure/system-clock";

const REVIEW_AT = new Date("2026-12-11T08:00:00.000Z");
const ROOT_AT = new Date("2026-12-11T08:30:00.000Z");
const REPLY_AT = new Date("2026-12-11T09:00:00.000Z");
// 返信から、静かな時間が過ぎた後の時刻。
const NOW = new Date(REPLY_AT.getTime() + INTAKE_QUIET_PERIOD_MS + 1000);
const HEAD = "a".repeat(40);

let db: AppDatabase;
let logs: string[];
let errors: unknown[];
let mayStart: number;
let now: Date;

beforeEach(() => {
  db = openTestDatabase();
  logs = [];
  errors = [];
  mayStart = 0;
  now = NOW;
  const products = createSqliteProductRepository(db, {
    clock: systemClock,
    entry: "api",
  });
  products.add({
    id: "p1",
    name: "Blog",
    createdAt: REVIEW_AT,
    updatedAt: REVIEW_AT,
  });
  products.addRepository({
    id: "r1",
    productId: "p1",
    fullName: "acme/blog",
    githubId: "R_1",
    createdAt: REVIEW_AT,
  });
  createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
    { pullRequestReview: true, pullRequestReviewPosting: true },
    "api",
  );
  addReview("1", {});
});

afterEach(() => {
  db.$client.close();
});

// タスクの PR ごとに、タスクと、実行、レビューの記録、投稿(送った)、行のコメントを足す。タスクは確認待ち。
function addReview(
  suffix: string,
  options: {
    readonly trigger?: ReviewTrigger;
    readonly createdAt?: Date;
    readonly comments?: readonly string[];
    readonly item?: string;
    readonly pullRequest?: string;
    readonly number?: number;
  },
) {
  const item = options.item ?? "item-1";
  const pullRequest = options.pullRequest ?? "PR_1";
  const number = options.number ?? 7;
  if (suffix === "1" || options.item !== undefined) {
    createSqlitePullRequestIntakeStore(db).addItem({
      item: {
        id: item,
        title: `acme/blog#${number} のレビュー`,
        kind: "review",
        description: "",
        productId: null,
        repository: null,
        source: "github_pull_request",
        status: "todo",
        createdAt: REVIEW_AT,
        updatedAt: REVIEW_AT,
      },
      pullRequest: {
        id: pullRequest,
        repository: "acme/blog",
        repositoryId: "R_1",
        number,
        url: `https://github.com/acme/blog/pull/${number}`,
      },
      triggeredAt: REVIEW_AT,
      headSha: HEAD,
      at: REVIEW_AT,
    });
  }
  const runId = `run-${suffix}`;
  createSqliteRunRepository(db).add({
    id: runId,
    workItemId: item,
    attempt: Number(suffix),
    repository: "acme/blog",
    branch: `chore/afk-${suffix}`,
    startedAt: options.createdAt ?? REVIEW_AT,
    extensionRepository: null,
    extensionSha: null,
  });
  createSqlitePullRequestReviewStore(db).record({
    id: `review-${suffix}`,
    pullRequestId: pullRequest,
    runId,
    headSha: HEAD,
    viewerLogin: "me",
    configSha: "b".repeat(40),
    mode: "read_only",
    allowedMode: "read_only",
    trigger: options.trigger ?? "label",
    draftPolicy: "others",
    createdAt: options.createdAt ?? REVIEW_AT,
  });
  db.run(
    sql`INSERT INTO pull_request_review_posts (id, review_id, state, reason, attempts, draft, comments_read, updated_at) VALUES (${`post-${suffix}`}, ${`review-${suffix}`}, 'posted', NULL, 1, 0, 1, ${REVIEW_AT.getTime()})`,
  );
  for (const comment of options.comments ?? ["root-1"]) {
    db.run(
      sql`INSERT INTO pull_request_review_comments (github_node_id, post_id) VALUES (${comment}, ${`post-${suffix}`})`,
    );
  }
  db.run(sql`UPDATE work_items SET status = 'reported' WHERE id = ${item}`);
}

function reply(id: string, overrides: Partial<ReplyMeta> = {}): ReplyMeta {
  return {
    id,
    rootId: "root-1",
    rootCreatedAt: ROOT_AT,
    resolved: false,
    createdAt: REPLY_AT,
    updatedAt: REPLY_AT,
    lastEditedAt: null,
    author: { kind: "user", id: "U_me", login: "me" },
    editorId: null,
    state: "SUBMITTED",
    isMinimized: false,
    createdViaEmail: false,
    authorAssociation: "OWNER",
    ...overrides,
  };
}

const BOB = { kind: "user", id: "U_bob", login: "bob" } as const;

function scan(
  replies: readonly ReplyMeta[],
  overrides: Partial<ReplyScan["pullRequest"]> = {},
): ReplyScan {
  return {
    viewerId: "U_me",
    pullRequest: {
      id: "PR_1",
      state: "OPEN",
      authorId: "U_author",
      ...overrides,
    },
    replies,
    truncated: false,
  };
}

type Fakes = {
  readonly github: GithubReviewReplies;
  readonly comments: Pick<GithubComments, "readContents">;
  readonly reads: string[];
  readonly roles: string[];
  readonly contents: string[][];
  /** 目のリアクションをつけたコメントの ID。 */
  readonly reacted: string[];
  readonly reactions: GithubReactions;
};

function content(
  id: string,
  overrides: Partial<GithubCommentContent> = {},
): GithubCommentContent {
  return {
    kind: "review_comment",
    id,
    updatedAt: REPLY_AT,
    editor: null,
    isMinimized: false,
    body: `Text of ${id}`,
    path: "src/cache.ts",
    line: 12,
    originalLine: 12,
    startLine: null,
    diffHunk: null,
    commitOid: null,
    outdated: false,
    ...overrides,
  };
}

function fakes(options: {
  readonly scans?: Record<string, GithubAnswer<ReplyScan | null>>;
  readonly roles?: Record<string, GithubAnswer<string | null>>;
  readonly contents?: (
    ids: readonly string[],
  ) => GithubAnswer<readonly GithubCommentContent[]>;
  /** 本文を GitHub に断られる返信の ID。 */
  readonly refused?: ReadonlySet<string>;
  readonly reaction?: (subjectId: string) => ReactAnswer;
}): Fakes {
  const reads: string[] = [];
  const roles: string[] = [];
  const contents: string[][] = [];
  const reacted: string[] = [];
  return {
    reads,
    roles,
    contents,
    reacted,
    reactions: {
      addEyes: async ({ subjectId }) => {
        reacted.push(subjectId);
        return options.reaction?.(subjectId) ?? { ok: true };
      },
    },
    github: {
      readReplies: async (fullName, number) => {
        reads.push(`${fullName}#${number}`);
        return (
          options.scans?.[`${fullName}#${number}`] ?? {
            ok: false,
            failure: "gh_unexpected",
          }
        );
      },
      readRole: async (fullName, login) => {
        roles.push(`${fullName}|${login}`);
        return options.roles?.[login] ?? { ok: true, value: "write" };
      },
    },
    comments: {
      readContents: async (requested) => {
        const ids = requested.map((comment) => comment.id);
        contents.push([...ids]);
        const refused = new Set(ids.filter((id) => options.refused?.has(id)));
        const answer = options.contents?.(ids) ?? {
          ok: true,
          value: ids.filter((id) => !refused.has(id)).map((id) => content(id)),
        };
        return answer.ok
          ? { ok: true, value: { contents: answer.value, refused } }
          : answer;
      },
    },
  };
}

function round(parts: Fakes) {
  return createStartPullRequestRereviews({
    settings: createSqliteFactorySettingsRepository(db, { clock: systemClock }),
    store: createSqliteReviewReplyStore(db),
    reviewPosts: createSqliteReviewPostStore(db),
    github: parts.github,
    comments: parts.comments,
    reactions: parts.reactions,
    pause: async () => undefined,
    clock: { now: () => now },
    onMayStart: () => {
      mayStart += 1;
    },
    log: (message) => logs.push(message),
    onError: (error) => errors.push(error),
  });
}

function ok(value: ReplyScan | null): GithubAnswer<ReplyScan | null> {
  return { ok: true, value };
}

function fail(failure: GhFailure): GithubAnswer<never> {
  return { ok: false, failure };
}

function statusOf(id = "item-1"): unknown {
  return db.values(sql`SELECT status FROM work_items WHERE id = ${id}`)[0]?.[0];
}

function replyRows(): unknown[][] {
  return db.values(
    sql`SELECT github_node_id, disposition, reason, author_is_viewer FROM pull_request_review_replies ORDER BY created_at, github_node_id`,
  );
}

describe("the reaction of eyes to a reply", () => {
  test("is added to the reply that started a re-review", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });

    await round(parts)();

    expect(parts.reacted).toEqual(["reply-1"]);
  });

  test("is added to every reply that was counted", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(scan([reply("reply-1"), reply("reply-2")])),
      },
    });

    await round(parts)();

    expect(parts.reacted).toEqual(["reply-1", "reply-2"]);
  });

  test("is not added to a reply that was ignored", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(scan([reply("reply-1"), reply("reply-2")])),
      },
      contents: (ids) => ({
        ok: true,
        value: ids.map((id) =>
          content(id, id === "reply-1" ? { isMinimized: true } : {}),
        ),
      }),
    });

    await round(parts)();

    expect(parts.reacted).toEqual(["reply-2"]);
  });

  test("is not added when no reply was counted", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
      contents: (ids) => ({
        ok: true,
        value: ids.map((id) => content(id, { isMinimized: true })),
      }),
    });

    await round(parts)();

    expect(parts.reacted).toEqual([]);
  });

  test("is not added again in a later round", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });
    const run = round(parts);
    await run();

    await run();

    expect(parts.reacted).toEqual(["reply-1"]);
  });

  test("does not undo the re-review when the reaction fails", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
      reaction: () => ({ ok: false, outcome: "rejected" }),
    });

    await round(parts)();

    expect(statusOf()).toBe("todo");
  });

  test("counts the reactions of every pull request against one limit of the round", async () => {
    addReview("2", {
      item: "item-2",
      pullRequest: "PR_2",
      number: 8,
      comments: ["root-8"],
    });
    const ids = (prefix: string) =>
      Array.from({ length: 6 }, (_, index) => `${prefix}-${index}`);
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(scan(ids("a").map((id) => reply(id)))),
        "acme/blog#8": ok(
          scan(
            ids("b").map((id) => reply(id, { rootId: "root-8" })),
            { id: "PR_2" },
          ),
        ),
      },
    });

    await round(parts)();

    expect(parts.reacted).toHaveLength(MAX_REACTIONS_PER_ROUND);
  });

  test("stops reading the other pull requests when GitHub limits the rate", async () => {
    addReview("2", {
      item: "item-2",
      pullRequest: "PR_2",
      number: 8,
      comments: ["root-8"],
    });
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(scan([reply("reply-1")])),
        "acme/blog#8": ok(
          scan([reply("reply-8", { rootId: "root-8" })], { id: "PR_2" }),
        ),
      },
      reaction: () => ({ ok: false, outcome: "rate_limited" }),
    });

    await round(parts)();

    expect(parts.reads).toEqual(["acme/blog#7"]);
  });
});

describe("when a reply is under a finding", () => {
  test("starts a re-review of a reply that the viewer wrote", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });

    await round(parts)();

    expect({
      status: statusOf(),
      replies: replyRows(),
      mayStart,
      logs,
    }).toEqual({
      status: "todo",
      replies: [["reply-1", "counted", null, 1]],
      mayStart: 1,
      logs: [
        "Started a re-review of the pull request acme/blog#7: 1 reply(ies) to the findings",
      ],
    });
  });

  test("keeps the text, the name, the place and the time of the reply for the re-review", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });

    await round(parts)();

    expect(
      db.values(
        sql`SELECT body, author_login, path, line, review_comment_id, review_id FROM pull_request_review_replies`,
      ),
    ).toEqual([["Text of reply-1", "me", "src/cache.ts", 12, "root-1", null]]);
  });

  test("leaves a request for a re-review by the reply for the preparation", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });

    await round(parts)();

    expect(
      db.values(sql`SELECT rereview_trigger FROM github_pull_requests`),
    ).toEqual([["reply"]]);
  });

  test("makes one re-review of a burst of replies", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([
            reply("reply-1"),
            reply("reply-2", {
              createdAt: new Date(REPLY_AT.getTime() + 1000),
            }),
            reply("reply-3", {
              createdAt: new Date(REPLY_AT.getTime() + 2000),
            }),
          ]),
        ),
      },
    });

    await round(parts)();

    expect([
      db.values(
        sql`SELECT count(*) FROM work_item_status_changes WHERE reason = 'rereview'`,
      ),
      replyRows().map((row) => row[1]),
    ]).toEqual([[[1]], ["counted", "counted", "counted"]]);
  });

  test("reads the text of the counted replies in one call, oldest first", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([
            reply("reply-b", {
              createdAt: new Date(REPLY_AT.getTime() + 1000),
            }),
            reply("reply-a"),
          ]),
        ),
      },
    });

    await round(parts)();

    expect(parts.contents).toEqual([["reply-a", "reply-b"]]);
  });

  test("does not start another re-review for the same reply in the next round", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });
    const run = round(parts);
    await run();
    db.run(sql`UPDATE work_items SET status = 'reported'`);
    mayStart = 0;

    await run();

    expect([statusOf(), mayStart, parts.contents]).toEqual([
      "reported",
      0,
      [["reply-1"]],
    ]);
  });

  test("trusts the author of the pull request without asking GitHub", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([
            reply("reply-1", {
              author: { kind: "user", id: "U_author", login: "alice" },
              authorAssociation: "CONTRIBUTOR",
            }),
          ]),
        ),
      },
    });

    await round(parts)();

    expect([statusOf(), parts.roles, replyRows()]).toEqual([
      "todo",
      [],
      [["reply-1", "counted", null, 0]],
    ]);
  });

  test("counts a reply of a collaborator who has write access", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([
            reply("reply-1", {
              author: BOB,
              authorAssociation: "COLLABORATOR",
            }),
          ]),
        ),
      },
      roles: { bob: { ok: true, value: "maintain" } },
    });

    await round(parts)();

    expect([statusOf(), parts.roles, replyRows()]).toEqual([
      "todo",
      ["acme/blog|bob"],
      [["reply-1", "counted", null, 0]],
    ]);
  });

  test("asks GitHub once for the same person in a round", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([
            reply("reply-1", { author: BOB }),
            reply("reply-2", { author: BOB }),
          ]),
        ),
      },
    });

    await round(parts)();

    expect(parts.roles).toEqual(["acme/blog|bob"]);
  });

  test("does not count a reply of a collaborator who only reads", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1", { author: BOB })])) },
      roles: { bob: { ok: true, value: "read" } },
    });

    await round(parts)();

    expect([statusOf(), replyRows()]).toEqual([
      "reported",
      [["reply-1", "ignored", "no_write_access", 0]],
    ]);
  });

  test("does not count a reply when GitHub does not tell the role", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1", { author: BOB })])) },
      roles: { bob: { ok: true, value: null } },
    });

    await round(parts)();

    expect([statusOf(), replyRows()]).toEqual([
      "reported",
      [["reply-1", "ignored", "permission_unreadable", 0]],
    ]);
  });

  test("does not count a reply of a person who is not a collaborator, without asking GitHub", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([
            reply("reply-1", { author: BOB, authorAssociation: "CONTRIBUTOR" }),
          ]),
        ),
      },
    });

    await round(parts)();

    expect([statusOf(), parts.roles, replyRows()]).toEqual([
      "reported",
      [],
      [["reply-1", "ignored", "no_write_access", 0]],
    ]);
  });

  test("records nothing and tries again when the role cannot be read", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1", { author: BOB })])) },
      roles: { bob: fail("gh_network") },
    });
    const run = round(parts);

    await run();

    expect([statusOf(), replyRows()]).toEqual(["reported", []]);
  });

  test("counts the reply in a later round when the role can be read then", async () => {
    const answers: GithubAnswer<string | null>[] = [
      fail("gh_network"),
      { ok: true, value: "write" },
    ];
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1", { author: BOB })])) },
    });
    const github: GithubReviewReplies = {
      ...parts.github,
      readRole: async () => answers.shift() ?? fail("gh_unexpected"),
    };
    const run = round({ ...parts, github });

    await run();
    await run();

    expect(statusOf()).toBe("todo");
  });

  test("does not ask for the role of the second person when the limit of the rate was reached", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([
            reply("reply-1", { author: BOB }),
            reply("reply-2", {
              author: { kind: "user", id: "U_carol", login: "carol" },
            }),
          ]),
        ),
      },
      roles: { bob: fail("gh_rate_limited") },
    });

    await round(parts)();

    expect(parts.roles).toEqual(["acme/blog|bob"]);
  });

  test("starts no re-review for a person whose role could not be read, even if another reply is counted", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([reply("reply-1"), reply("reply-2", { author: BOB })]),
        ),
      },
      roles: { bob: fail("gh_network") },
    });

    await round(parts)();

    expect([statusOf(), replyRows()]).toEqual(["reported", []]);
  });

  test("records the replies that are ignored for sure while the others wait", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([
            reply("reply-1", { author: BOB }),
            reply("reply-2", { createdViaEmail: true }),
          ]),
        ),
      },
      roles: { bob: fail("gh_network") },
    });

    await round(parts)();

    expect(replyRows()).toEqual([["reply-2", "ignored", "email", 0]]);
  });

  test.each([
    ["minimized", { isMinimized: true }],
    ["email", { createdViaEmail: true }],
    ["not_user", { author: { kind: "other" } }],
    ["edited_by_other", { editorId: "U_x", lastEditedAt: REPLY_AT }],
  ] as const)(
    "records a reply that is ignored as %s",
    async (reason, overrides) => {
      const parts = fakes({
        scans: { "acme/blog#7": ok(scan([reply("reply-1", overrides)])) },
      });

      await round(parts)();

      expect([statusOf(), replyRows()]).toEqual([
        "reported",
        [["reply-1", "ignored", reason, 0]],
      ]);
    },
  );

  test("does not read the text of a reply that is ignored", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(scan([reply("reply-1", { isMinimized: true })])),
      },
    });

    await round(parts)();

    expect(parts.contents).toEqual([]);
  });
});

describe("what is not a reply to a finding", () => {
  test.each([
    [
      "a reply under a thread that the review did not write",
      { rootId: "root-9" },
    ],
    ["a comment of a review that was not sent", { state: "PENDING" }],
    ["a reply in a resolved thread", { resolved: true }],
    [
      "a reply that is not after the first comment of the thread",
      { createdAt: ROOT_AT },
    ],
    ["a comment that the factory wrote", { id: "root-1" }],
  ] as const)("does not even record %s", async (_name, overrides) => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1", overrides)])) },
    });

    await round(parts)();

    expect([statusOf(), replyRows(), parts.contents]).toEqual([
      "reported",
      [],
      [],
    ]);
  });

  describe("in a thread that the factory resolved", () => {
    // `review-2` の再レビューが、`review-1` の位置 0 の指摘(`root-1`)のスレッドを、返信の後に解決した。
    function resolvedBy(reason: string | null = null) {
      addReview("2", {
        createdAt: new Date(REVIEW_AT.getTime() + 60_000),
        comments: ["root-2"],
        trigger: "reply",
      });
      db.run(
        sql`UPDATE pull_request_review_comments SET finding_index = 0 WHERE github_node_id = 'root-1'`,
      );
      db.run(
        sql`INSERT INTO pull_request_review_thread_resolves (review_id, finding_index, previous_review_id, state, reason, attempts, updated_at) VALUES ('review-2', 0, 'review-1', 'resolved', ${reason}, 0, ${REPLY_AT.getTime() + 3_600_000})`,
      );
    }

    function resolveReasons() {
      return db.values(
        sql`SELECT reason FROM pull_request_review_thread_resolves`,
      );
    }

    test("counts a reply that was not seen, whenever it was written", async () => {
      resolvedBy();
      const parts = fakes({
        scans: {
          "acme/blog#7": ok(scan([reply("reply-1", { resolved: true })])),
        },
      });

      await round(parts)();

      expect(statusOf()).toBe("todo");
    });

    test("does not count a reply again that was seen", async () => {
      resolvedBy();
      db.run(
        sql`INSERT INTO pull_request_review_replies (github_node_id, pull_request_id, review_comment_id, disposition, review_id, author_is_viewer, created_at, seen_at) VALUES ('reply-1', 'PR_1', 'root-1', 'counted', 'review-2', 0, ${REPLY_AT.getTime()}, ${REPLY_AT.getTime()})`,
      );
      const parts = fakes({
        scans: {
          "acme/blog#7": ok(scan([reply("reply-1", { resolved: true })])),
        },
      });

      await round(parts)();

      expect(statusOf()).toBe("reported");
    });

    test("does not count a reply in a thread that was already resolved before the factory tried", async () => {
      resolvedBy("already_resolved");
      const parts = fakes({
        scans: {
          "acme/blog#7": ok(scan([reply("reply-1", { resolved: true })])),
        },
      });

      await round(parts)();

      expect(statusOf()).toBe("reported");
    });

    test("forgets that the factory resolved a thread that was opened again, and counts the reply as before", async () => {
      resolvedBy();
      const parts = fakes({
        scans: {
          "acme/blog#7": ok(scan([reply("reply-1", { resolved: false })])),
        },
      });

      await round(parts)();

      expect([statusOf(), resolveReasons()]).toEqual([
        "todo",
        [["already_resolved"]],
      ]);
    });

    test("keeps the mark of a thread that is still resolved", async () => {
      resolvedBy();
      db.run(
        sql`INSERT INTO pull_request_review_replies (github_node_id, pull_request_id, review_comment_id, disposition, review_id, author_is_viewer, created_at, seen_at) VALUES ('reply-1', 'PR_1', 'root-1', 'counted', 'review-2', 0, ${REPLY_AT.getTime()}, ${REPLY_AT.getTime()})`,
      );
      const parts = fakes({
        scans: {
          "acme/blog#7": ok(scan([reply("reply-1", { resolved: true })])),
        },
      });

      await round(parts)();

      expect(resolveReasons()).toEqual([[null]]);
    });
  });

  test("counts a reply under a finding of an older review", async () => {
    addReview("2", {
      createdAt: new Date(REVIEW_AT.getTime() + 60_000),
      comments: ["root-2"],
      trigger: "reply",
    });
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });

    await round(parts)();

    expect(statusOf()).toBe("todo");
  });

  test("counts a reply that was written before the latest review began", async () => {
    addReview("2", {
      createdAt: new Date(REPLY_AT.getTime() + 1000),
      comments: ["root-2"],
      trigger: "relabel",
    });
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });

    await round(parts)();

    expect(statusOf()).toBe("todo");
  });

  test("does not count a comment that an older review wrote", async () => {
    addReview("2", {
      createdAt: new Date(REVIEW_AT.getTime() + 60_000),
      comments: ["root-2"],
      trigger: "reply",
    });
    db.run(
      sql`INSERT INTO pull_request_review_comments (github_node_id, post_id) VALUES ('old-reply', 'post-1')`,
    );
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([
            reply("old-reply", {
              rootId: "root-2",
              createdAt: new Date(REVIEW_AT.getTime() + 120_000),
            }),
          ]),
        ),
      },
    });

    await round(parts)();

    expect(replyRows()).toEqual([]);
  });

  test("does nothing for a pull request that is not open", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(scan([reply("reply-1")], { state: "MERGED" })),
      },
    });

    await round(parts)();

    expect([statusOf(), replyRows()]).toEqual(["reported", []]);
  });

  test("does nothing when the answer is about another pull request", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")], { id: "PR_9" })) },
    });

    await round(parts)();

    expect([statusOf(), replyRows()]).toEqual(["reported", []]);
  });

  test("does nothing when the pull request cannot be read", async () => {
    const parts = fakes({ scans: { "acme/blog#7": ok(null) } });

    await round(parts)();

    expect([statusOf(), logs]).toEqual(["reported", []]);
  });

  test("does nothing for a review whose post is not sent", async () => {
    db.run(sql`UPDATE pull_request_review_posts SET state = 'posted_draft'`);
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });

    await round(parts)();

    expect(parts.reads).toEqual([]);
  });
});

describe("the quiet period", () => {
  test("waits while the newest reply was written within the quiet period", async () => {
    now = new Date(REPLY_AT.getTime() + INTAKE_QUIET_PERIOD_MS - 1);
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });

    await round(parts)();

    expect([statusOf(), replyRows(), parts.contents]).toEqual([
      "reported",
      [],
      [],
    ]);
  });

  test("starts the re-review in a later round", async () => {
    now = new Date(REPLY_AT.getTime() + INTAKE_QUIET_PERIOD_MS - 1);
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });
    const run = round(parts);
    await run();
    now = NOW;

    await run();

    expect(statusOf()).toBe("todo");
  });

  test("waits for the whole burst when one more reply is new", async () => {
    now = new Date(REPLY_AT.getTime() + INTAKE_QUIET_PERIOD_MS + 500);
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([
            reply("reply-1"),
            reply("reply-2", {
              createdAt: new Date(now.getTime() - 1000),
              updatedAt: new Date(now.getTime() - 1000),
            }),
          ]),
        ),
      },
    });

    await round(parts)();

    expect(statusOf()).toBe("reported");
  });
});

describe("the text of a reply", () => {
  test.each([
    ["it was minimized", { isMinimized: true }, "minimized"],
    [
      "someone else edited it",
      { editor: { kind: "user", id: "U_x" } },
      "edited_by_other",
    ],
    ["a bot edited it", { editor: { kind: "other" } }, "edited_by_other"],
    ["it is empty", { body: "  " }, "empty"],
    [
      "the factory wrote it with the hidden marker",
      { body: "<!-- afktory -->\nfixed" },
      "auto_reply",
    ],
    [
      "the factory wrote it with the first line of the older posts",
      { body: "[自動返信] fixed" },
      "auto_reply",
    ],
  ] as const)(
    "ignores a reply when %s after the metadata was read",
    async (_name, overrides, reason) => {
      const parts = fakes({
        scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
        contents: (ids) => ({
          ok: true,
          value: ids.map((id) => content(id, overrides)),
        }),
      });

      await round(parts)();

      expect([statusOf(), replyRows()]).toEqual([
        "reported",
        [["reply-1", "ignored", reason, 1]],
      ]);
    },
  );

  test("counts a reply that its writer edited", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
      contents: (ids) => ({
        ok: true,
        value: ids.map((id) =>
          content(id, { editor: { kind: "user", id: "U_me" } }),
        ),
      }),
    });

    await round(parts)();

    expect(statusOf()).toBe("todo");
  });

  test("counts a reply of someone else that starts with the hidden marker of the factory", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([
            reply("reply-1", {
              author: { kind: "user", id: "U_author", login: "author" },
            }),
          ]),
        ),
      },
      contents: (ids) => ({
        ok: true,
        value: ids.map((id) =>
          content(id, { body: "<!-- afktory -->\nlook again" }),
        ),
      }),
    });

    await round(parts)();

    expect(statusOf()).toBe("todo");
  });

  test("does not count a reply that the factory posted, even when the viewer is another account now", async () => {
    db.run(
      sql`INSERT INTO github_comments (kind, github_node_id, origin_run_id, disposition, seen_at) VALUES ('review_comment', 'reply-1', 'run-1', 'factory_posted', ${NOW.getTime()})`,
    );
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([
            reply("reply-1", {
              author: { kind: "user", id: "U_author", login: "author" },
            }),
          ]),
        ),
      },
      contents: (ids) => ({
        ok: true,
        value: ids.map((id) =>
          content(id, { body: "<!-- afktory -->\nfixed" }),
        ),
      }),
    });

    await round(parts)();

    expect([statusOf(), replyRows(), parts.contents]).toEqual([
      "reported",
      [],
      [],
    ]);
  });

  test("counts a reply of the same author that the factory did not post", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([
            reply("reply-1", {
              author: { kind: "user", id: "U_author", login: "author" },
            }),
          ]),
        ),
      },
    });

    await round(parts)();

    expect(statusOf()).toBe("todo");
  });

  test("ignores a reply that was deleted before the text was read", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
      contents: () => ({ ok: true, value: [] }),
    });

    await round(parts)();

    expect(replyRows()).toEqual([["reply-1", "ignored", "gone", 1]]);
  });

  test("starts a re-review for the other replies and leaves out one that GitHub refuses", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(scan([reply("reply-1"), reply("reply-2")])),
      },
      refused: new Set(["reply-1"]),
    });

    await round(parts)();

    expect([
      statusOf(),
      replyRows().map((row) => row.slice(0, 2)),
      parts.reacted,
    ]).toEqual(["todo", [["reply-2", "counted"]], ["reply-2"]]);
  });

  test("reads a refused reply again and counts it once GitHub shows it", async () => {
    const refused = new Set(["reply-1"]);
    const run = round(
      fakes({
        scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
        refused,
      }),
    );

    await run();
    const afterRefusal = [statusOf(), replyRows()];
    refused.clear();
    await run();

    expect([afterRefusal, statusOf()]).toEqual([["reported", []], "todo"]);
  });

  test("says once that GitHub refuses the text of a reply", async () => {
    const run = round(
      fakes({
        scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
        refused: new Set(["reply-1"]),
      }),
    );

    await run();
    await run();

    expect(logs).toEqual([
      "GitHub refused to show the text of 1 reply(ies) of the pull request acme/blog#7",
    ]);
  });

  test("says again that GitHub refuses a reply after the text could be read", async () => {
    const refused = new Set(["reply-1"]);
    const scans = { "acme/blog#7": ok(scan([reply("reply-1")])) };
    const run = round(
      fakes({
        scans,
        refused,
        // 空の本文は数えないので、読めた回にも、タスクは確認待ちのまま残る。
        contents: (ids) => ({
          ok: true,
          value: ids
            .filter((id) => !refused.has(id))
            .map((id) => content(id, { body: "" })),
        }),
      }),
    );

    await run();
    refused.clear();
    await run();
    refused.add("reply-2");
    scans["acme/blog#7"] = ok(scan([reply("reply-1"), reply("reply-2")]));
    await run();

    const line =
      "GitHub refused to show the text of 1 reply(ies) of the pull request acme/blog#7";
    expect(logs).toEqual([line, line]);
  });

  test("still starts a re-review for the other replies when one is ignored", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(scan([reply("reply-1"), reply("reply-2")])),
      },
      contents: (ids) => ({
        ok: true,
        value: ids.map((id) =>
          content(id, id === "reply-1" ? { isMinimized: true } : {}),
        ),
      }),
    });

    await round(parts)();

    expect([statusOf(), replyRows().map((row) => row[1])]).toEqual([
      "todo",
      ["ignored", "counted"],
    ]);
  });

  test("starts no re-review when the text cannot be read, and tries again later", async () => {
    let failing = true;
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
      contents: (ids) =>
        failing
          ? fail("gh_network")
          : { ok: true, value: ids.map((id) => content(id)) },
    });
    const run = round(parts);

    await run();
    const afterFailure = [statusOf(), replyRows()];
    failing = false;
    await run();

    expect([afterFailure, statusOf()]).toEqual([["reported", []], "todo"]);
  });

  test("says once that the text cannot be read", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
      contents: () => fail("gh_network"),
    });
    const run = round(parts);

    await run();
    await run();

    expect(logs).toEqual([
      "Could not read the text of the replies of the pull request acme/blog#7 (gh_network)",
    ]);
  });

  test("records the replies that are ignored for sure even when the text cannot be read", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(
          scan([reply("reply-1"), reply("reply-2", { isMinimized: true })]),
        ),
      },
      contents: () => fail("gh_network"),
    });

    await round(parts)();

    expect(replyRows()).toEqual([["reply-2", "ignored", "minimized", 0]]);
  });

  test("stops reading the other pull requests when the text read hits the limit of the rate", async () => {
    addReview("2", {
      item: "item-2",
      pullRequest: "PR_2",
      number: 8,
      comments: ["root-8"],
    });
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(scan([reply("reply-1")])),
        "acme/blog#8": ok(
          scan([reply("reply-8", { rootId: "root-8" })], { id: "PR_2" }),
        ),
      },
      contents: () => fail("gh_rate_limited"),
    });

    await round(parts)();

    expect(parts.reads).toEqual(["acme/blog#7"]);
  });

  // 書いた時刻を1秒ずつずらした返信。静かな時間が過ぎたところまで、時刻も進める。
  function manyReplies(count: number): ReplyMeta[] {
    now = new Date(REPLY_AT.getTime() + 100 * 1000 + INTAKE_QUIET_PERIOD_MS);
    return Array.from({ length: count }, (_, index) =>
      reply(`reply-${String(index).padStart(2, "0")}`, {
        createdAt: new Date(REPLY_AT.getTime() + index * 1000),
        updatedAt: new Date(REPLY_AT.getTime() + index * 1000),
      }),
    );
  }

  test("counts a later reply in the next round when refused replies filled the limit", async () => {
    const many = manyReplies(REREVIEW_REPLIES_MAX + 1);
    const run = round(
      fakes({
        scans: { "acme/blog#7": ok(scan(many)) },
        refused: new Set(
          many.slice(0, REREVIEW_REPLIES_MAX).map(({ id }) => id),
        ),
      }),
    );

    await run();
    const afterRefusal = [statusOf(), replyRows()];
    await run();

    expect([
      afterRefusal,
      statusOf(),
      replyRows().map((row) => row.slice(0, 2)),
    ]).toEqual([
      ["reported", []],
      "todo",
      [[`reply-${REREVIEW_REPLIES_MAX}`, "counted"]],
    ]);
  });

  test("does not record a refused reply as over the limit when others fill it later", async () => {
    const many = manyReplies(REREVIEW_REPLIES_MAX + 2);
    const scans = { "acme/blog#7": ok(scan(many.slice(0, 1))) };
    const run = round(fakes({ scans, refused: new Set(["reply-00"]) }));

    await run();
    scans["acme/blog#7"] = ok(scan(many));
    await run();

    expect([
      replyRows().some((row) => row[0] === "reply-00"),
      db.values(
        sql`SELECT github_node_id FROM pull_request_review_replies WHERE reason = 'over_limit'`,
      ),
    ]).toEqual([false, [[`reply-${REREVIEW_REPLIES_MAX + 1}`]]]);
  });

  test("records no reply as over the limit when the text cannot be read", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(scan(manyReplies(REREVIEW_REPLIES_MAX + 1))),
      },
      contents: () => fail("gh_network"),
    });

    await round(parts)();

    expect(replyRows()).toEqual([]);
  });

  test("counts only the oldest replies up to the limit, and records the others as seen", async () => {
    const many = Array.from({ length: REREVIEW_REPLIES_MAX + 2 }, (_, index) =>
      reply(`reply-${String(index).padStart(2, "0")}`, {
        createdAt: new Date(REPLY_AT.getTime() + index * 1000),
        updatedAt: new Date(REPLY_AT.getTime() + index * 1000),
      }),
    );
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan(many)) },
    });
    now = new Date(REPLY_AT.getTime() + 100 * 1000 + INTAKE_QUIET_PERIOD_MS);

    await round(parts)();

    expect([
      parts.contents[0]?.length,
      db.values(
        sql`SELECT count(*) FROM pull_request_review_replies WHERE reason = 'over_limit'`,
      ),
      db.values(
        sql`SELECT count(*) FROM pull_request_review_replies WHERE disposition = 'counted'`,
      ),
    ]).toEqual([REREVIEW_REPLIES_MAX, [[2]], [[REREVIEW_REPLIES_MAX]]]);
  });

  test("keeps the text of a long reply cut", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
      contents: (ids) => ({
        ok: true,
        value: ids.map((id) => content(id, { body: "x".repeat(9000) })),
      }),
    });

    await round(parts)();

    expect(
      db.values(sql`SELECT length(body) FROM pull_request_review_replies`),
    ).toEqual([[4000]]);
  });
});

describe("the limit of the re-reviews by the replies", () => {
  function addReplyReviews(count: number) {
    for (let n = 2; n < 2 + count; n += 1) {
      addReview(String(n), {
        trigger: "reply",
        createdAt: new Date(REVIEW_AT.getTime() + n * 1000),
        comments: [],
      });
      db.run(
        sql`UPDATE pull_request_review_comments SET post_id = ${`post-${n}`} WHERE github_node_id = 'root-1'`,
      );
    }
  }

  test("reads nothing once the limit was reached, and says so once", async () => {
    addReplyReviews(REREVIEW_LIMIT);
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });
    const run = round(parts);

    await run();
    await run();

    expect([parts.reads, statusOf(), logs]).toEqual([
      [],
      "reported",
      [
        `Did not read the replies of the pull request acme/blog#7: ${REREVIEW_LIMIT} automatic re-reviews were done in a row`,
      ],
    ]);
  });

  test.each([
    ["stops at a limit that was lowered", 1, 1, "reported"],
    ["goes on past the default when the limit was raised", 3, 4, "todo"],
  ])("%s", async (_name, reviews, rereviewLimit, status) => {
    createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
      { rereviewLimit },
      "api",
    );
    addReplyReviews(reviews);
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });

    await round(parts)();

    expect(statusOf()).toBe(status);
  });

  test("still reads when one re-review is left", async () => {
    addReplyReviews(REREVIEW_LIMIT - 1);
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(scan([reply("reply-1")])),
      },
    });

    await round(parts)();

    expect(statusOf()).toBe("todo");
  });

  test("counts a reply that was written while the limit was reached once, after a re-label", async () => {
    addReplyReviews(REREVIEW_LIMIT);
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });
    const run = round(parts);
    await run();
    addReview("9", {
      trigger: "relabel",
      createdAt: new Date(REPLY_AT.getTime() + 1000),
      comments: [],
    });

    await run();
    await run();

    expect(replyRows()).toEqual([["reply-1", "counted", null, 1]]);
  });

  test("starts again after a re-label", async () => {
    addReplyReviews(REREVIEW_LIMIT);
    addReview("9", {
      trigger: "relabel",
      createdAt: new Date(REVIEW_AT.getTime() + 60_000),
      comments: [],
    });
    db.run(
      sql`UPDATE pull_request_review_comments SET post_id = 'post-9' WHERE github_node_id = 'root-1'`,
    );
    const parts = fakes({
      scans: {
        "acme/blog#7": ok(scan([reply("reply-1")])),
      },
    });

    await round(parts)();

    expect(statusOf()).toBe("todo");
  });
});

describe("the replies that could not be read to the end", () => {
  test("says once that only a part of the replies was read", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok({ ...scan([]), truncated: true }) },
    });
    const run = round(parts);

    await run();
    await run();

    expect(logs).toEqual([
      "Read only a part of the replies of the pull request acme/blog#7: there are more than the limit of the read",
    ]);
  });

  test("says it again when it happens after a read that was complete", async () => {
    let truncated = true;
    const parts = fakes({});
    const github: GithubReviewReplies = {
      ...parts.github,
      readReplies: async () => ok({ ...scan([]), truncated }),
    };
    const run = round({ ...parts, github });

    await run();
    truncated = false;
    await run();
    truncated = true;
    await run();

    expect(logs).toHaveLength(2);
  });

  test("still counts the replies that were read", async () => {
    const parts = fakes({
      scans: {
        "acme/blog#7": ok({ ...scan([reply("reply-1")]), truncated: true }),
      },
    });

    await round(parts)();

    expect(statusOf()).toBe("todo");
  });
});

describe("the failures", () => {
  test("says once that the replies cannot be read, and again after they could", async () => {
    let failing = true;
    const parts = fakes({});
    const github: GithubReviewReplies = {
      ...parts.github,
      readReplies: async () => (failing ? fail("gh_network") : ok(scan([]))),
    };
    const run = round({ ...parts, github });

    await run();
    await run();
    failing = false;
    await run();
    failing = true;
    await run();

    expect(logs).toEqual([
      "Could not read the replies of the pull request acme/blog#7 (gh_network)",
      "Could not read the replies of the pull request acme/blog#7 (gh_network)",
    ]);
  });

  test("stops reading the other pull requests when the limit of the rate was reached", async () => {
    addReview("2", {
      item: "item-2",
      pullRequest: "PR_2",
      number: 8,
      comments: ["root-8"],
    });
    const parts = fakes({
      scans: { "acme/blog#7": fail("gh_rate_limited") },
    });

    await round(parts)();

    expect(parts.reads).toEqual(["acme/blog#7"]);
  });

  test("goes on to the next pull request when one cannot be read", async () => {
    addReview("2", {
      item: "item-2",
      pullRequest: "PR_2",
      number: 8,
      comments: ["root-8"],
    });
    const parts = fakes({
      scans: {
        "acme/blog#7": fail("gh_network"),
        "acme/blog#8": ok(
          scan([reply("reply-8", { rootId: "root-8" })], { id: "PR_2" }),
        ),
      },
    });

    await round(parts)();

    expect([statusOf("item-1"), statusOf("item-2")]).toEqual([
      "reported",
      "todo",
    ]);
  });

  test("hands the error of one pull request to the handler and goes on", async () => {
    addReview("2", {
      item: "item-2",
      pullRequest: "PR_2",
      number: 8,
      comments: ["root-8"],
    });
    const parts = fakes({
      scans: {
        "acme/blog#8": ok(
          scan([reply("reply-8", { rootId: "root-8" })], { id: "PR_2" }),
        ),
      },
    });
    const github: GithubReviewReplies = {
      ...parts.github,
      readReplies: async (fullName, number) => {
        if (number === 7) throw new Error("boom");
        return parts.github.readReplies(fullName, number);
      },
    };

    await round({ ...parts, github })();

    expect([errors.length, statusOf("item-2")]).toEqual([1, "todo"]);
  });

  test("says that the item moved when it is no longer waiting for a reader", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });
    const comments: Fakes["comments"] = {
      readContents: async (requested) => {
        db.run(sql`UPDATE work_items SET status = 'done'`);
        return parts.comments.readContents(requested);
      },
    };

    await round({ ...parts, comments })();

    expect([replyRows(), logs]).toEqual([
      [],
      [
        "Did not start a re-review of the pull request acme/blog#7: its review item is no longer waiting for a reader",
      ],
    ]);
  });
});

describe("the switches", () => {
  test("does not call GitHub when the pull request review is off", async () => {
    createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
      { pullRequestReview: false },
      "api",
    );
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });

    await round(parts)();

    expect(parts.reads).toEqual([]);
  });

  test("does not call GitHub when the posting of the reviews is off", async () => {
    createSqliteFactorySettingsRepository(db, { clock: systemClock }).update(
      { pullRequestReviewPosting: false },
      "api",
    );
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });

    await round(parts)();

    expect(parts.reads).toEqual([]);
  });

  test("writes nothing when the review is turned off while the replies are read", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });
    const github: GithubReviewReplies = {
      ...parts.github,
      readReplies: async (fullName, number) => {
        createSqliteFactorySettingsRepository(db, {
          clock: systemClock,
        }).update({ pullRequestReview: false }, "api");
        return parts.github.readReplies(fullName, number);
      },
    };

    await round({ ...parts, github })();

    expect([statusOf(), replyRows()]).toEqual(["reported", []]);
  });

  test("writes nothing when the posting is turned off while the roles are read", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1", { author: BOB })])) },
    });
    const github: GithubReviewReplies = {
      ...parts.github,
      readRole: async (fullName, login) => {
        createSqliteFactorySettingsRepository(db, {
          clock: systemClock,
        }).update({ pullRequestReviewPosting: false }, "api");
        return parts.github.readRole(fullName, login);
      },
    };

    await round({ ...parts, github })();

    expect([statusOf(), replyRows()]).toEqual(["reported", []]);
  });

  test("writes nothing when the review is turned off while the text is read", async () => {
    const parts = fakes({
      scans: { "acme/blog#7": ok(scan([reply("reply-1")])) },
    });
    const comments: Fakes["comments"] = {
      readContents: async (requested) => {
        createSqliteFactorySettingsRepository(db, {
          clock: systemClock,
        }).update({ pullRequestReview: false }, "api");
        return parts.comments.readContents(requested);
      },
    };

    await round({ ...parts, comments })();

    expect([statusOf(), replyRows()]).toEqual(["reported", []]);
  });
});
