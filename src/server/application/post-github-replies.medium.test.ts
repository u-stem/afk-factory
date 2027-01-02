import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq, sql } from "drizzle-orm";

import {
  MAX_WRITES_PER_ROUND,
  READ_RETRY_BASE_MS,
  READ_RETRY_MAX_MS,
  WRITE_PAUSE_MS,
} from "@/server/application/github-write-round";
import { withoutFrame } from "@/server/application/loggable-error.test-support";
import type { GithubComments } from "@/server/application/ports/github-comments";
import type { WriteAnswer } from "@/server/application/ports/github-replies";
import type { LeakScanResult } from "@/server/application/ports/leak-scanner";
import type { ReplyPostStore } from "@/server/application/ports/reply-post-store";
import {
  createPostGithubReplies,
  type PostGithubReplies,
} from "@/server/application/post-github-replies";
import { RATE_LIMIT_BACKOFF_MS } from "@/server/application/rate-limit-backoff";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { FAILURE_NOTICE } from "@/server/domain/github-reply";
import type { PrTextLeakFinding } from "@/server/domain/leak-findings";
import {
  MAX_POST_ATTEMPTS,
  POST_RETRY_DELAY_MS,
  STALE_POSTING_MS,
} from "@/server/domain/post-attempt";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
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
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";
import { createPostTextPreparer } from "@/server/infrastructure/markdown/post-text-preparer";

const SETTINGS_ON = {
  ...DEFAULT_FACTORY_SETTINGS,
  pullRequestReview: true,
  pullRequestReviewPosting: true,
};

const START = new Date(FINISHED_AT.getTime() + 60_000);
const OTHER_SHA = "f".repeat(40);

let db: AppDatabase;
let now: Date;
// 返信の投稿を初めて動かした時刻。既定は、実行が終わる前。null なら、最初の回が今の時刻を書く。
let enabledAt: Date | null;

beforeEach(() => {
  db = openTestDatabase();
  now = START;
  enabledAt = new Date(FINISHED_AT.getTime() - 3_600_000);
});

afterEach(() => {
  db.$client.close();
});

type Thread = { readonly threadId: string; readonly body: string };
type Conversation = { readonly pullRequestId: string; readonly body: string };

// 偽の ports が答える値と、受けた呼び出し。各テストは、必要なものだけを差し替える。
type HeadAnswer = Awaited<ReturnType<GithubComments["readPullRequestHead"]>>;

type PullRequestAnswer = Awaited<ReturnType<GithubComments["readPullRequest"]>>;

type Config = {
  // 読むたびに答えが違うときは、リポジトリと番号から答える関数にする。
  pullRequest:
    | PullRequestAnswer
    | ((fullName: string, number: number) => PullRequestAnswer);
  // 書き込みの直前に、もう一度読む PR の印。関数なら、読むたびに呼ぶ。
  head: HeadAnswer | (() => HeadAnswer);
  write: (call: Thread | Conversation) => WriteAnswer | Promise<WriteAnswer>;
  leak: LeakScanResult<PrTextLeakFinding>;
  // この Mac のフォルダと、書き換える先の名前。
  folders: readonly { path: string; placeholder: string }[];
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
    folders: [
      {
        path: "/Users/alice/.local/share/afk",
        placeholder: "AFKTORY_DATA",
      },
      { path: "/Users/alice", placeholder: "~" },
    ],
    ...overrides,
  };
  const posted: (Thread | Conversation)[] = [];
  const reads: string[] = [];
  const headReads: string[] = [];
  const scans: { title: string; body: string }[] = [];
  const logs: string[] = [];
  const pauses: number[] = [];
  let nextId = 0;
  const base = createSqliteReplyPostStore(db);
  if (enabledAt !== null) base.enabledAt(enabledAt);
  const post: PostGithubReplies = createPostGithubReplies({
    onFailure: () => {},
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
    settings: { get: () => SETTINGS_ON },
    replies: {
      resolveThread: async () => ({ ok: true }),
      hideReview: async () => ({ ok: true }),
      replyToThread: async (input) => {
        posted.push(input);
        return config.write(input);
      },
      commentOnPullRequest: async (input) => {
        posted.push(input);
        return config.write(input);
      },
    },
    leaks: {
      scanText: async ({ title, body }) => {
        scans.push({ title, body });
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
    log: (message) => logs.push(withoutFrame(message)),
  });
  return {
    config,
    post,
    posted,
    reads,
    headReads,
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

// 同じ PR を別のタスクとして持つ、2つ目の依頼を足す。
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
        body: `<!-- afktory -->\n**✅ 対応しました** ― ${PUSHED_SHA}\n\nボタンの色を青にしました。\n\n<sub>afktory による自動の返信です</sub>`,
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
        body: "<!-- afktory -->\n**💬 質問に回答します**\n返信先: https://github.com/acme/web/pull/7#issuecomment-100\n\n理由は次のとおりです。\n\n<sub>afktory による自動の返信です</sub>",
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
        body: "<!-- afktory -->\n**↩️ 対応を見送りました**\n返信先: https://github.com/acme/web/pull/7#pullrequestreview-100\n\n方針に合いません。\n\n<sub>afktory による自動の返信です</sub>",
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

describe("the text of the reply", () => {
  function replying(body: string): SeededEntry {
    return {
      id: "e1",
      kind: "issue_comment",
      reply: { kind: "answer", body },
    };
  }

  const MARKDOWN = [
    "### 原因",
    "",
    "- `a.ts` の **二重の読み出し**",
    "- [設計の文書](https://example.com/design)",
    "",
    "```ts",
    "const a = 1;",
    "```",
  ].join("\n");

  test("writes the answer as the Markdown that the agent wrote, after the frame", async () => {
    const { post, posted } = setUp();
    seed({ entries: [replying(MARKDOWN)] });

    await post();

    expect(posted[0]?.body).toBe(
      `<!-- afktory -->\n**💬 質問に回答します**\n返信先: https://github.com/acme/web/pull/7#issuecomment-100\n\n${MARKDOWN}\n\n<sub>afktory による自動の返信です</sub>`,
    );
  });

  test("does not quote any line of the comment", async () => {
    const { post, posted } = setUp();
    seed({ entries: [replying("理由\n\n別の段落\nbors merge")] });

    await post();

    expect(
      (posted[0]?.body ?? "")
        .split("\n")
        .filter((line) => line.startsWith(">")),
    ).toEqual([]);
  });

  test("wraps a mention in a code span", async () => {
    const { post, posted } = setUp();
    seed({
      entries: [replying("@user に聞いてください。@types/node も要ります。")],
    });

    await post();

    expect(posted[0]?.body).toContain(
      "`@user` に聞いてください。`@types/node` も要ります。",
    );
  });

  test("leaves a reference as the agent wrote it", async () => {
    const { post, posted } = setUp();
    seed({ entries: [replying("fixes #1 and owner/repo#2")] });

    await post();

    expect(posted[0]?.body).toContain("fixes #1 and owner/repo#2");
  });

  test("keeps a slash command at the start of a line from acting as a command", async () => {
    const { post, posted } = setUp();
    seed({ entries: [replying("fixes #1\n/deploy now")] });

    await post();

    expect(posted[0]?.body).toContain("fixes #1\n\\/deploy now");
  });

  test("leaves a suggestion block that has a mention as it is", async () => {
    const { post, posted } = setUp();
    const block = "```suggestion\n@Override\n```";
    seed({ entries: [replying(`こう直せます。\n\n${block}`)] });

    await post();

    expect(posted[0]?.body).toContain(`\n\n${block}`);
  });

  test("removes a comment that the agent hid in the answer", async () => {
    const { post, posted } = setUp();
    seed({ entries: [replying("はい。<!-- afktory-review:x -->")] });

    await post();

    expect(posted[0]?.body).not.toContain("<!-- afktory-review");
  });

  test("does not let the agent write the hidden marker of the factory again", async () => {
    const { post, posted } = setUp();
    seed({ entries: [replying("はい。\n\n<!-- afktory -->")] });

    await post();

    expect(posted[0]?.body.split("<!-- afktory -->")).toHaveLength(2);
  });

  test("does not let the agent write the footer of the factory again", async () => {
    const { post, posted } = setUp();
    seed({
      entries: [replying("はい。\n\n<sub>afktory による自動の返信です</sub>")],
    });

    await post();

    expect(
      posted[0]?.body.split("<sub>afktory による自動の返信です</sub>"),
    ).toHaveLength(2);
  });

  test("posts a reply that has a URL of another host", async () => {
    const { post, posted } = setUp();
    seed({ entries: [replying("see https://example.com/x")] });

    await post();

    expect([posted.length, records()]).toEqual([
      1,
      [["e1", "posted", null, 1, expect.any(String)]],
    ]);
  });

  test("posts even where a workflow could react to comments, because it does not read the workflows", async () => {
    const { post, posted, reads } = setUp();
    seed({ entries: [replying("はい。")] });

    await post();

    expect([posted.length, reads.length]).toEqual([1, 1]);
  });
});

describe("the gate of the names of this Mac", () => {
  function replying(body: string): SeededEntry[] {
    return [
      { id: "e1", kind: "issue_comment", reply: { kind: "answer", body } },
    ];
  }

  test("holds a reply that has the user name as a segment of a path", async () => {
    const { post, posted } = setUp();
    seed({ entries: replying("in /home/alice/code") });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "held", "local_path", 0, null]],
    ]);
  });

  test("holds a reply whose rewriting does not settle", async () => {
    // 書き換えた名前が、また同じパスに当たる。書き換えが、いつまでも落ち着かない。
    const { post, posted } = setUp({
      folders: [{ path: "/Users/alice", placeholder: "/Users/alice/a" }],
    });
    seed({ entries: replying("see /Users/alice") });

    await post();

    expect([posted, records()]).toEqual([
      [],
      [["e1", "held", "mention_found", 0, null]],
    ]);
  });

  test("does not retry a held reply", async () => {
    const { post, posted } = setUp();
    seed({ entries: replying("in /home/alice/code") });
    await post();
    after(24 * 3_600_000);

    await post();

    expect(posted).toEqual([]);
  });

  test("writes the home folder as a tilde instead of holding the reply", async () => {
    const { post, posted } = setUp();
    seed({ entries: replying("ファイルは /Users/alice/work/a.ts です") });

    await post();

    expect(posted[0]?.body).toContain("ファイルは ~/work/a.ts です");
  });

  test("writes the data folder under its own name", async () => {
    const { post, posted } = setUp();
    seed({ entries: replying("in /Users/alice/.local/share/afk/runs/1/a.ts") });

    await post();

    expect(posted[0]?.body).toContain("in AFKTORY_DATA/runs/1/a.ts");
  });

  test("does not write the typed text of the screen specially", async () => {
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

    expect(posted).toHaveLength(1);
  });
});

describe("the gate of the scan for secrets", () => {
  test("scans the text of the agent and the whole comment", async () => {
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
        body: "<!-- afktory -->\n**💬 質問に回答します**\n返信先: https://github.com/acme/web/pull/7#issuecomment-100\n\nghp_abc を使います\n\n<sub>afktory による自動の返信です</sub>",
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
      leak: { kind: "failed", detail: "betterleaks is missing" },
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
    const { post, scans } = setUp();
    seed({ result: "failed", entries: [REVIEW_COMMENT] });

    await post();

    expect(scans).toEqual([]);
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
          reply: { kind: "answer", body: "in /home/alice/code" },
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
    // 読めない間は、何も記録しないので、投稿の候補は変わらない。時間のほとんどを占める候補の読み出しは、1回だけにする。
    const { post, reads } = setUp({ pullRequest: FAILED }, (store) => {
      let listed: ReturnType<ReplyPostStore["listPostable"]> | undefined;
      return {
        ...store,
        listPostable: (sinceMs, onInvalid) =>
          (listed ??= store.listPostable(sinceMs, onInvalid)),
      };
    });
    seed({ entries: [REVIEW_COMMENT] });

    // 1分ごとの見張りを、20分ごとにまとめて確かめる。上限は60分なので、3日で百回に届かない。
    // 間を空けない誤りなら、216回読むので、落ちる。
    for (let step = 0; step < (3 * 24 * 60) / 20; step += 1) {
      await post();
      after(20 * 60_000);
    }

    // 上限が60分なので、3日の間、試し直しが続けば、少なくとも1時間に1回は読む。1回も読まない誤りも、試し直しを途中でやめる誤りも、落とす。
    // 候補の一覧は固定しているので、候補が途中で消える誤り(投稿する期間を縮めたときなど)は、ここでは見つからない。
    expect(reads.length).toBeGreaterThanOrEqual(3 * 24);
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
      beginAll: () => {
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
      beginAll: (starts, at) => {
        if (
          starts.some(({ target }) => target.requestId === "request-of-item-1")
        ) {
          throw new Error("SECRET database failure");
        }
        return store.beginAll(starts, at);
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

  const LINE =
    "Failed to post the replies of the change request request-of-item-1 (acme/web#7); going on with the next request (Error)";

  test("writes the line again only when the failure starts or changes", async () => {
    const { post, logs } = setUp({}, throwingFirst);
    seedTwo();
    await post();
    after(READ_RETRY_BASE_MS);

    await post();

    expect(logs.filter((line) => line === LINE)).toHaveLength(1);
  });

  test("logs a fixed line with the ids and the name of the error", async () => {
    const { post, logs } = setUp({}, throwingFirst);
    seedTwo();

    await post();

    expect(logs).toContain(LINE);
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
          reply: { kind: "answer" as const, body: "in /home/alice/code" },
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

  test("writes the post as unknown even while the rate limit holds the round off", async () => {
    let calls = 0;
    const { post } = setUp({
      write: () => {
        calls += 1;
        if (calls === 1) throw new Error("the write failed");
        return { ok: false, outcome: "rate_limited" };
      },
    });
    seed({ entries: [REVIEW_COMMENT] });
    seedOther({
      finishedAt: new Date(FINISHED_AT.getTime() + 1000),
      entries: [{ id: "e2", kind: "issue_comment" }],
    });
    await post();
    // 2回目の回も、回数の上限に当たり、控える間が、1つ目の記録が古くなる時刻を越えて続く。
    after(RATE_LIMIT_BACKOFF_MS);
    await post();
    after(STALE_POSTING_MS - RATE_LIMIT_BACKOFF_MS + 1);

    await post();

    expect(records()[0]).toEqual(["e1", "failed", "unknown_outcome", 1, null]);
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
      beginAll: () => false,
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
