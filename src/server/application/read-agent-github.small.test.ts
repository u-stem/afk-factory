import { describe, expect, test } from "bun:test";

import type { AgentGithubSessions } from "@/server/application/agent-github-sessions";
import type {
  GithubComment,
  GithubReader,
  IssueDetail,
  IssueSummary,
  PullRequestDetail,
  PullRequestReview,
  PullRequestSummary,
} from "@/server/application/ports/github-reader";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { PullRequestSnapshot } from "@/server/application/ports/github-review-pull-requests";
import {
  AGENT_GITHUB_DIFF_PAGE_SIZE,
  createReadAgentGithub,
} from "@/server/application/read-agent-github";
import type { GhFailure } from "@/server/domain/gh-failure";

const TOKEN = "token-1";
const REPOSITORY = "acme/blog";

const SUMMARY: PullRequestSummary = {
  number: 7,
  title: "Add search",
  state: "open",
  draft: false,
  author: "alice",
  head: "feature/search",
  base: "main",
  labels: ["feature"],
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-02T00:00:00Z",
  url: "https://github.com/acme/blog/pull/7",
};

const COMMENT: GithubComment = {
  author: "bob",
  body: "Looks good",
  createdAt: "2026-12-02T00:00:00Z",
};

const REVIEW: PullRequestReview = {
  author: "bob",
  state: "approved",
  body: "Ship it",
  submittedAt: "2026-12-02T01:00:00Z",
};

const DETAIL: PullRequestDetail = {
  ...SUMMARY,
  headSha: "a".repeat(40),
  body: "Adds search.",
  mergeable: "mergeable",
  additions: 10,
  deletions: 2,
  changedFiles: 1,
  files: [{ path: "src/search.ts", additions: 10, deletions: 2 }],
  checks: [{ name: "test", status: "completed", conclusion: "success" }],
  comments: [COMMENT],
  reviews: [REVIEW],
};

const ISSUE_SUMMARY: IssueSummary = {
  number: 3,
  title: "Search is missing",
  state: "open",
  author: "carol",
  labels: ["bug"],
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-02T00:00:00Z",
  url: "https://github.com/acme/blog/issues/3",
};

const ISSUE: IssueDetail = {
  ...ISSUE_SUMMARY,
  body: "Please add search.",
  comments: [COMMENT],
};

type Calls = unknown[][];

type ReaderAnswers = {
  list?: GithubAnswer<readonly PullRequestSummary[]>;
  pullRequest?: GithubAnswer<PullRequestDetail | null>;
  diff?: GithubAnswer<string | null>;
  issues?: GithubAnswer<readonly IssueSummary[]>;
  issue?: GithubAnswer<IssueDetail | null>;
};

// 呼ばれた読み取りと引数を残す。答えは、成功を既定にして、上書きできる。
function fakeReader(answers: ReaderAnswers = {}) {
  const calls: Calls = [];
  const reader: GithubReader = {
    listPullRequests: async (fullName, filter) => {
      calls.push(["listPullRequests", fullName, filter]);
      return answers.list ?? { ok: true, value: [SUMMARY] };
    },
    readPullRequest: async (fullName, number) => {
      calls.push(["readPullRequest", fullName, number]);
      return answers.pullRequest ?? { ok: true, value: DETAIL };
    },
    readPullRequestDiff: async (fullName, number) => {
      calls.push(["readPullRequestDiff", fullName, number]);
      return answers.diff ?? { ok: true, value: "" };
    },
    listIssues: async (fullName, filter) => {
      calls.push(["listIssues", fullName, filter]);
      return answers.issues ?? { ok: true, value: [ISSUE_SUMMARY] };
    },
    readIssue: async (fullName, number) => {
      calls.push(["readIssue", fullName, number]);
      return answers.issue ?? { ok: true, value: ISSUE };
    },
  };
  return { reader, calls };
}

const GRANTED: ReturnType<AgentGithubSessions["use"]> = {
  ok: true,
  repository: REPOSITORY,
  scope: null,
};

// コードを動かすレビューの実行。レビューする PR は #7、ユーザーは alice である。
const NARROWED: ReturnType<AgentGithubSessions["use"]> = {
  ok: true,
  repository: REPOSITORY,
  scope: {
    pullRequestNumber: 7,
    pullRequestId: "PR_7",
    headSha: "a".repeat(40),
    viewerLogin: "alice",
  },
};

// 範囲を狭めた実行が、PR を読む前に確かめる、PR の今の姿。先頭は、取り出したコミットと同じで、本文は、ユーザーのまま。
const SNAPSHOT: PullRequestSnapshot = {
  viewerId: "U_alice",
  viewerLogin: "alice",
  id: "PR_7",
  state: "open",
  authorId: "U_alice",
  isCrossRepository: false,
  headSha: "a".repeat(40),
  repositoryId: "R_1",
  repositoryName: "acme/blog",
  bodyEditedByOther: false,
  titleEditedByOther: false,
  labels: [],
  events: [],
};

function setUp(
  answers: ReaderAnswers = {},
  session: ReturnType<AgentGithubSessions["use"]> = GRANTED,
  snapshot: GithubAnswer<PullRequestSnapshot | null> = {
    ok: true,
    value: SNAPSHOT,
  },
) {
  const { reader, calls } = fakeReader(answers);
  let checks = 0;
  const tokens: string[] = [];
  const peeked: string[] = [];
  const read = createReadAgentGithub({
    sessions: {
      use: (token) => {
        tokens.push(token);
        return session;
      },
      peek: (token) => {
        peeked.push(token);
        return session.ok ? { ok: true, scope: session.scope } : { ok: false };
      },
    },
    reader,
    snapshots: {
      readPullRequest: async () => {
        checks += 1;
        return snapshot;
      },
    },
  });
  return { read, calls, tokens, peeked, checks: () => checks };
}

// 値が成功なら、その値。失敗なら、テストを失敗にする。
function valueOf<T>(
  answer:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly failure: string },
): T {
  if (!answer.ok) throw new Error(`expected a value, got ${answer.failure}`);
  return answer.value;
}

function comments(count: number, body = "text"): GithubComment[] {
  return Array.from({ length: count }, (_, index) => ({
    author: "bob",
    body: `${body} ${index}`,
    createdAt: "2026-12-02T00:00:00Z",
  }));
}

const FILTER = { state: "open", limit: 30 } as const;
const DIFF_REQUEST = { number: 7, path: null, offset: 0 };

describe("every operation", () => {
  const OPERATIONS: readonly [
    string,
    (read: ReturnType<typeof setUp>["read"]) => Promise<unknown>,
  ][] = [
    ["listPullRequests", (read) => read.listPullRequests(TOKEN, FILTER)],
    ["getPullRequest", (read) => read.getPullRequest(TOKEN, 7)],
    [
      "getPullRequestDiff",
      (read) => read.getPullRequestDiff(TOKEN, DIFF_REQUEST),
    ],
    ["listIssues", (read) => read.listIssues(TOKEN, FILTER)],
    ["getIssue", (read) => read.getIssue(TOKEN, 3)],
  ];

  test.each(OPERATIONS)(
    "hands the token to the sessions (%s)",
    async (_name, run) => {
      const { read, tokens } = setUp();

      await run(read);

      expect(tokens).toEqual([TOKEN]);
    },
  );

  test.each(OPERATIONS)(
    "reads nothing without a session (%s)",
    async (_name, run) => {
      const { read, calls } = setUp(
        {},
        { ok: false, reason: "unknown_session" },
      );

      await run(read);

      expect(calls).toEqual([]);
    },
  );

  test.each(OPERATIONS)(
    "reads the repository of the session (%s)",
    async (_name, run) => {
      const { read, calls } = setUp();

      await run(read);

      expect(calls.map((call) => call[1])).toEqual([REPOSITORY]);
    },
  );

  test.each<[string, "unknown_session" | "call_limit"]>([
    ["an unknown session", "unknown_session"],
    ["the call limit", "call_limit"],
  ])("answers the reason the session gives (%s)", async (_case, reason) => {
    const { read } = setUp({}, { ok: false, reason });

    expect(await read.getIssue(TOKEN, 3)).toEqual({
      ok: false,
      failure: reason,
    });
  });

  test.each<GhFailure>([
    "gh_missing",
    "gh_timeout",
    "gh_network",
    "gh_rate_limited",
    "gh_unexpected",
    "gh_unauthenticated",
    "gh_token_rejected",
  ])("answers the failure of gh (%s)", async (failure) => {
    const { read } = setUp({ pullRequest: { ok: false, failure } });

    expect(await read.getPullRequest(TOKEN, 7)).toEqual({
      ok: false,
      failure,
    });
  });
});

describe("listPullRequests", () => {
  test("passes the filter to the reader", async () => {
    const { read, calls } = setUp();

    await read.listPullRequests(TOKEN, { state: "merged", limit: 5 });

    expect(calls).toEqual([
      ["listPullRequests", REPOSITORY, { state: "merged", limit: 5 }],
    ]);
  });

  test("returns the pull requests", async () => {
    const { read } = setUp();

    expect(await read.listPullRequests(TOKEN, FILTER)).toEqual({
      ok: true,
      value: { pullRequests: [SUMMARY] },
    });
  });
});

describe("listIssues", () => {
  test("passes the filter to the reader", async () => {
    const { read, calls } = setUp();

    await read.listIssues(TOKEN, { state: "closed", limit: 5 });

    expect(calls).toEqual([
      ["listIssues", REPOSITORY, { state: "closed", limit: 5 }],
    ]);
  });

  test("returns the issues", async () => {
    const { read } = setUp();

    expect(await read.listIssues(TOKEN, FILTER)).toEqual({
      ok: true,
      value: { issues: [ISSUE_SUMMARY] },
    });
  });
});

describe("getPullRequest", () => {
  test("asks the reader for the number", async () => {
    const { read, calls } = setUp();

    await read.getPullRequest(TOKEN, 7);

    expect(calls).toEqual([["readPullRequest", REPOSITORY, 7]]);
  });

  test("returns a small pull request whole, with nothing omitted", async () => {
    const { read } = setUp();

    expect(await read.getPullRequest(TOKEN, 7)).toEqual({
      ok: true,
      value: {
        ...SUMMARY,
        headSha: DETAIL.headSha,
        body: "Adds search.",
        bodyTruncated: false,
        mergeable: "mergeable",
        additions: 10,
        deletions: 2,
        changedFiles: 1,
        files: DETAIL.files,
        omittedFiles: 0,
        checks: DETAIL.checks,
        omittedChecks: 0,
        comments: [{ ...COMMENT, bodyTruncated: false }],
        omittedComments: 0,
        reviews: [{ ...REVIEW, bodyTruncated: false }],
        omittedReviews: 0,
      },
    });
  });

  test("answers not_found when there is no such pull request", async () => {
    const { read } = setUp({ pullRequest: { ok: true, value: null } });

    expect(await read.getPullRequest(TOKEN, 99)).toEqual({
      ok: false,
      failure: "not_found",
    });
  });

  test("cuts a long body to 20000 characters and says so", async () => {
    const { read } = setUp({
      pullRequest: { ok: true, value: { ...DETAIL, body: "x".repeat(20_001) } },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([Array.from(value.body).length, value.bodyTruncated]).toEqual([
      20_000,
      true,
    ]);
  });

  test("keeps a body of exactly 20000 characters", async () => {
    const { read } = setUp({
      pullRequest: { ok: true, value: { ...DETAIL, body: "x".repeat(20_000) } },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect(value.bodyTruncated).toBe(false);
  });

  test("keeps the first part of a long body", async () => {
    const { read } = setUp({
      pullRequest: {
        ok: true,
        value: { ...DETAIL, body: `head${"x".repeat(20_000)}` },
      },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect(value.body.startsWith("headxx")).toBe(true);
  });

  test("keeps the last 30 comments and counts the rest", async () => {
    const { read } = setUp({
      pullRequest: { ok: true, value: { ...DETAIL, comments: comments(45) } },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([
      value.comments.map((comment) => comment.body),
      value.omittedComments,
    ]).toEqual([
      Array.from({ length: 30 }, (_, index) => `text ${index + 15}`),
      15,
    ]);
  });

  test("keeps exactly 30 comments", async () => {
    const { read } = setUp({
      pullRequest: { ok: true, value: { ...DETAIL, comments: comments(30) } },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([value.comments.length, value.omittedComments]).toEqual([30, 0]);
  });

  test("cuts a long comment to 4000 characters", async () => {
    const { read } = setUp({
      pullRequest: {
        ok: true,
        value: {
          ...DETAIL,
          comments: [{ ...COMMENT, body: "y".repeat(4_001) }],
        },
      },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect(Array.from(value.comments[0]?.body ?? "").length).toBe(4_000);
  });

  test("keeps fewer comments when the newest ones are long", async () => {
    const comments = Array.from({ length: 10 }, (_, index) => ({
      ...COMMENT,
      body: `${index}`.repeat(4_000),
    }));
    const { read } = setUp({
      pullRequest: { ok: true, value: { ...DETAIL, comments } },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([
      value.comments.length,
      value.comments[0]?.body.slice(0, 1),
      value.omittedComments,
    ]).toEqual([6, "4", 4]);
  });

  test("marks a cut comment as truncated", async () => {
    const { read } = setUp({
      pullRequest: {
        ok: true,
        value: {
          ...DETAIL,
          comments: [{ ...COMMENT, body: "y".repeat(4_001) }],
        },
      },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect(value.comments[0]?.bodyTruncated).toBe(true);
  });

  test("counts the files GitHub did not return as omitted", async () => {
    const files = Array.from({ length: 100 }, (_, index) => ({
      path: `f${index}.ts`,
      additions: 1,
      deletions: 0,
    }));
    const { read } = setUp({
      pullRequest: {
        ok: true,
        value: { ...DETAIL, files, changedFiles: 150 },
      },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect(value.omittedFiles).toBe(50);
  });

  test("keeps the author and the time of a cut comment", async () => {
    const { read } = setUp({
      pullRequest: {
        ok: true,
        value: {
          ...DETAIL,
          comments: [{ ...COMMENT, body: "y".repeat(4_001) }],
        },
      },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([value.comments[0]?.author, value.comments[0]?.createdAt]).toEqual([
      "bob",
      "2026-12-02T00:00:00Z",
    ]);
  });

  test("keeps the last 30 reviews and counts the rest", async () => {
    const reviews = Array.from({ length: 33 }, (_, index) => ({
      ...REVIEW,
      body: `review ${index}`,
    }));
    const { read } = setUp({
      pullRequest: { ok: true, value: { ...DETAIL, reviews } },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([value.reviews[0]?.body, value.omittedReviews]).toEqual([
      "review 3",
      3,
    ]);
  });

  test("cuts a long review to 4000 characters", async () => {
    const { read } = setUp({
      pullRequest: {
        ok: true,
        value: { ...DETAIL, reviews: [{ ...REVIEW, body: "z".repeat(4_001) }] },
      },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect(Array.from(value.reviews[0]?.body ?? "").length).toBe(4_000);
  });

  test("keeps the first 300 files and counts the rest", async () => {
    const files = Array.from({ length: 320 }, (_, index) => ({
      path: `f${index}.ts`,
      additions: 1,
      deletions: 0,
    }));
    const { read } = setUp({
      pullRequest: { ok: true, value: { ...DETAIL, files } },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([
      value.files.length,
      value.files[299]?.path,
      value.omittedFiles,
    ]).toEqual([300, "f299.ts", 20]);
  });

  test("keeps the first 100 checks and counts the rest", async () => {
    const checks = Array.from({ length: 130 }, (_, index) => ({
      name: `check ${index}`,
      status: "completed",
      conclusion: "success",
    }));
    const { read } = setUp({
      pullRequest: { ok: true, value: { ...DETAIL, checks } },
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([
      value.checks.length,
      value.checks[99]?.name,
      value.omittedChecks,
    ]).toEqual([100, "check 99", 30]);
  });
});

describe("getIssue", () => {
  test("asks the reader for the number", async () => {
    const { read, calls } = setUp();

    await read.getIssue(TOKEN, 3);

    expect(calls).toEqual([["readIssue", REPOSITORY, 3]]);
  });

  test("returns a small issue whole, with nothing omitted", async () => {
    const { read } = setUp();

    expect(await read.getIssue(TOKEN, 3)).toEqual({
      ok: true,
      value: {
        ...ISSUE_SUMMARY,
        body: "Please add search.",
        bodyTruncated: false,
        comments: [{ ...COMMENT, bodyTruncated: false }],
        omittedComments: 0,
      },
    });
  });

  test("answers not_found when there is no such issue", async () => {
    const { read } = setUp({ issue: { ok: true, value: null } });

    expect(await read.getIssue(TOKEN, 99)).toEqual({
      ok: false,
      failure: "not_found",
    });
  });

  test("cuts a long body to 20000 characters and says so", async () => {
    const { read } = setUp({
      issue: { ok: true, value: { ...ISSUE, body: "x".repeat(20_001) } },
    });

    const value = valueOf(await read.getIssue(TOKEN, 3));

    expect([Array.from(value.body).length, value.bodyTruncated]).toEqual([
      20_000,
      true,
    ]);
  });

  test("keeps the last 30 comments and counts the rest", async () => {
    const { read } = setUp({
      issue: { ok: true, value: { ...ISSUE, comments: comments(31) } },
    });

    const value = valueOf(await read.getIssue(TOKEN, 3));

    expect([value.comments[0]?.body, value.omittedComments]).toEqual([
      "text 1",
      1,
    ]);
  });

  test("cuts a long comment to 4000 characters", async () => {
    const { read } = setUp({
      issue: {
        ok: true,
        value: {
          ...ISSUE,
          comments: [{ ...COMMENT, body: "y".repeat(4_001) }],
        },
      },
    });

    const value = valueOf(await read.getIssue(TOKEN, 3));

    expect(Array.from(value.comments[0]?.body ?? "").length).toBe(4_000);
  });
});

describe("getPullRequestDiff", () => {
  const FILE_A =
    "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-1\n+2\n";
  const FILE_B =
    "diff --git a/b.ts b/b.ts\n--- a/b.ts\n+++ b/b.ts\n@@ -1 +1 @@\n-3\n+4\n";

  test("asks the reader for the number", async () => {
    const { read, calls } = setUp();

    await read.getPullRequestDiff(TOKEN, DIFF_REQUEST);

    expect(calls).toEqual([["readPullRequestDiff", REPOSITORY, 7]]);
  });

  test("returns a short diff as one page", async () => {
    const { read } = setUp({ diff: { ok: true, value: FILE_A + FILE_B } });

    expect(await read.getPullRequestDiff(TOKEN, DIFF_REQUEST)).toEqual({
      ok: true,
      value: {
        text: FILE_A + FILE_B,
        nextOffset: null,
        total: (FILE_A + FILE_B).length,
      },
    });
  });

  test("returns an empty diff as an empty page", async () => {
    const { read } = setUp({ diff: { ok: true, value: "" } });

    expect(await read.getPullRequestDiff(TOKEN, DIFF_REQUEST)).toEqual({
      ok: true,
      value: { text: "", nextOffset: null, total: 0 },
    });
  });

  test("answers not_found when there is no such pull request", async () => {
    const { read } = setUp({ diff: { ok: true, value: null } });

    expect(await read.getPullRequestDiff(TOKEN, DIFF_REQUEST)).toEqual({
      ok: false,
      failure: "not_found",
    });
  });

  test("answers not_found for a pull request that does not exist, even with a path", async () => {
    const { read } = setUp({ diff: { ok: true, value: null } });

    expect(
      await read.getPullRequestDiff(TOKEN, { ...DIFF_REQUEST, path: "a.ts" }),
    ).toEqual({ ok: false, failure: "not_found" });
  });

  test("narrows the diff to the file of the path", async () => {
    const { read } = setUp({ diff: { ok: true, value: FILE_A + FILE_B } });

    const value = valueOf(
      await read.getPullRequestDiff(TOKEN, { ...DIFF_REQUEST, path: "b.ts" }),
    );

    expect([value.text, value.total]).toEqual([FILE_B, FILE_B.length]);
  });

  test("answers not_found when the diff has no such file", async () => {
    const { read } = setUp({ diff: { ok: true, value: FILE_A + FILE_B } });

    expect(
      await read.getPullRequestDiff(TOKEN, { ...DIFF_REQUEST, path: "c.ts" }),
    ).toEqual({ ok: false, failure: "not_found" });
  });

  test("cuts a long diff into pages of 40000 units", async () => {
    const diff = "x".repeat(AGENT_GITHUB_DIFF_PAGE_SIZE + 10);
    const { read } = setUp({ diff: { ok: true, value: diff } });

    const value = valueOf(await read.getPullRequestDiff(TOKEN, DIFF_REQUEST));

    expect([value.text.length, value.nextOffset, value.total]).toEqual([
      40_000, 40_000, 40_010,
    ]);
  });

  test("returns the next page from the offset", async () => {
    const diff = "x".repeat(AGENT_GITHUB_DIFF_PAGE_SIZE + 10);
    const { read } = setUp({ diff: { ok: true, value: diff } });

    const value = valueOf(
      await read.getPullRequestDiff(TOKEN, { ...DIFF_REQUEST, offset: 40_000 }),
    );

    expect([value.text.length, value.nextOffset]).toEqual([10, null]);
  });

  test("pages the narrowed diff, not the whole diff", async () => {
    const big = `diff --git a/big.ts b/big.ts\n--- a/big.ts\n+++ b/big.ts\n@@ -1 +1 @@\n+${"x".repeat(AGENT_GITHUB_DIFF_PAGE_SIZE)}\n`;
    const { read } = setUp({ diff: { ok: true, value: FILE_A + big } });

    const value = valueOf(
      await read.getPullRequestDiff(TOKEN, {
        number: 7,
        path: "big.ts",
        offset: 0,
      }),
    );

    expect(value.total).toBe(big.length);
  });
});

describe("a run that may run code", () => {
  const MINE: GithubComment = { ...COMMENT, author: "Alice", body: "Mine" };
  const THEIRS: GithubComment = { ...COMMENT, author: "mallory", body: "Hi" };
  const MY_REVIEW: PullRequestReview = { ...REVIEW, author: "alice" };
  const MALLORY_REVIEW: PullRequestReview = { ...REVIEW, author: "mallory" };
  const OWN_DETAIL: PullRequestDetail = {
    ...DETAIL,
    author: "alice",
    comments: [MINE, THEIRS, { ...THEIRS, author: null }],
    reviews: [MY_REVIEW, MALLORY_REVIEW],
  };

  function narrowed(
    pullRequest: PullRequestDetail | null = OWN_DETAIL,
    snapshot?: GithubAnswer<PullRequestSnapshot | null>,
  ) {
    return setUp(
      { pullRequest: { ok: true, value: pullRequest } },
      NARROWED,
      snapshot,
    );
  }

  const EDITED: GithubAnswer<PullRequestSnapshot | null> = {
    ok: true,
    value: { ...SNAPSHOT, bodyEditedByOther: true },
  };
  const MOVED: GithubAnswer<PullRequestSnapshot | null> = {
    ok: true,
    value: { ...SNAPSHOT, headSha: "b".repeat(40) },
  };

  test("withholds the description that someone else edited last", async () => {
    const { read } = narrowed(OWN_DETAIL, EDITED);

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([value.body, value.bodyWithheld]).toEqual(["", true]);
  });

  test("tells the agent that the description was withheld, and not to fetch it by other means", async () => {
    const { read } = narrowed(OWN_DETAIL, EDITED);

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect(value.notice).toContain(
      "The description was last edited by someone other than the user who runs the factory, so it was withheld.",
    );
  });

  test("tells the agent not to fetch the withheld conversation by other means", async () => {
    const { read } = narrowed();

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect(value.notice).toContain("Do not fetch the withheld text");
  });

  describe("when someone else changed the title last", () => {
    const RENAMED: GithubAnswer<PullRequestSnapshot | null> = {
      ok: true,
      value: { ...SNAPSHOT, titleEditedByOther: true },
    };

    test("withholds the title", async () => {
      const { read } = narrowed(OWN_DETAIL, RENAMED);

      const value = valueOf(await read.getPullRequest(TOKEN, 7));

      expect([value.title, value.titleWithheld]).toEqual(["", true]);
    });

    test("tells the agent that the title was withheld", async () => {
      const { read } = narrowed(OWN_DETAIL, RENAMED);

      const value = valueOf(await read.getPullRequest(TOKEN, 7));

      expect(value.notice).toContain(
        "The title was last changed by someone other than the user who runs the factory, so it was withheld.",
      );
    });

    test("keeps the description", async () => {
      const { read } = narrowed(OWN_DETAIL, RENAMED);

      const value = valueOf(await read.getPullRequest(TOKEN, 7));

      expect([value.body, value.bodyWithheld]).toEqual([
        "Adds search.",
        undefined,
      ]);
    });
  });

  test("keeps the title when the user changed it last", async () => {
    const { read } = narrowed();

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([value.title, value.titleWithheld]).toEqual([
      OWN_DETAIL.title,
      undefined,
    ]);
  });

  test("keeps the description when the user edited it last", async () => {
    const { read } = narrowed();

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([value.body, value.bodyWithheld]).toEqual([
      "Adds search.",
      undefined,
    ]);
  });

  test("reads nothing more once the head of the pull request moved", async () => {
    const { read, calls } = narrowed(OWN_DETAIL, MOVED);

    const answer = await read.getPullRequest(TOKEN, 7);

    expect([answer, calls]).toEqual([{ ok: false, failure: "head_moved" }, []]);
  });

  test("does not read the diff either once the head moved", async () => {
    const { read, calls } = narrowed(OWN_DETAIL, MOVED);

    const answer = await read.getPullRequestDiff(TOKEN, DIFF_REQUEST);

    expect([answer, calls]).toEqual([{ ok: false, failure: "head_moved" }, []]);
  });

  test("reads nothing when the pull request cannot be checked", async () => {
    const { read, calls } = narrowed(OWN_DETAIL, {
      ok: false,
      failure: "gh_network",
    });

    const answer = await read.getPullRequest(TOKEN, 7);

    expect([answer, calls]).toEqual([{ ok: false, failure: "gh_network" }, []]);
  });

  test("reads nothing when the pull request is gone", async () => {
    const { read } = narrowed(OWN_DETAIL, { ok: true, value: null });

    expect(await read.getPullRequest(TOKEN, 7)).toEqual({
      ok: false,
      failure: "not_found",
    });
  });

  test("does not check a run that only reads", async () => {
    const { read, checks } = setUp();

    await read.getPullRequest(TOKEN, 7);

    expect(checks()).toBe(0);
  });

  test("returns only the conversation that the user wrote", async () => {
    const { read } = narrowed();

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([
      value.comments.map((comment) => comment.body),
      value.reviews.map((review) => review.body),
    ]).toEqual([["Mine"], [REVIEW.body]]);
  });

  test("does not return a comment or a review that the factory posted as the user", async () => {
    const { read } = narrowed({
      ...OWN_DETAIL,
      comments: [
        MINE,
        { ...MINE, body: "<!-- afk-factory -->\nA reply of the factory" },
        {
          ...MINE,
          body: "  <!-- afk-factory -->\nA reply with a space before",
        },
        { ...MINE, body: "[自動返信] A reply of the factory that is older" },
      ],
      reviews: [
        MY_REVIEW,
        {
          ...MY_REVIEW,
          body: "<!-- afk-factory -->\n\nThe summary of a review",
        },
      ],
    });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([
      value.comments.map((comment) => comment.body),
      value.reviews.map((review) => review.body),
      [value.withheldComments, value.withheldReviews],
    ]).toEqual([["Mine"], [REVIEW.body], [3, 1]]);
  });

  test("counts what it withheld", async () => {
    const { read } = narrowed();

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([value.withheldComments, value.withheldReviews]).toEqual([2, 1]);
  });

  test("tells the agent how many were withheld", async () => {
    const { read } = narrowed();

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect(value.notice).toContain(
      "2 comments and 1 reviews by other people were withheld",
    );
  });

  test("tells the agent when nothing was withheld", async () => {
    const { read } = narrowed({ ...OWN_DETAIL, comments: [MINE], reviews: [] });

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect(value.notice).toContain("Every comment and review shown here");
  });

  test("does not read a pull request that another person wrote", async () => {
    const { read } = narrowed({ ...OWN_DETAIL, author: "mallory" });

    expect(await read.getPullRequest(TOKEN, 7)).toEqual({
      ok: false,
      failure: "not_found",
    });
  });

  test("does not read a pull request that the user wrote but is not the one under review", async () => {
    const { read, calls } = narrowed();

    const answer = await read.getPullRequest(TOKEN, 8);

    expect([answer, calls]).toEqual([
      { ok: false, failure: "not_allowed" },
      [],
    ]);
  });

  test("does not read the diff of another pull request", async () => {
    const { read, calls } = narrowed();

    const answer = await read.getPullRequestDiff(TOKEN, {
      ...DIFF_REQUEST,
      number: 8,
    });

    expect([answer, calls]).toEqual([
      { ok: false, failure: "not_allowed" },
      [],
    ]);
  });

  test("reads the diff of the pull request under review", async () => {
    const { read } = narrowed();

    const answer = await read.getPullRequestDiff(TOKEN, DIFF_REQUEST);

    expect(answer.ok).toBe(true);
  });

  test("does not list pull requests", async () => {
    const { read, calls } = narrowed();

    const answer = await read.listPullRequests(TOKEN, FILTER);

    expect([answer, calls]).toEqual([
      { ok: false, failure: "not_allowed" },
      [],
    ]);
  });

  test("does not list or read issues", async () => {
    const { read, calls } = narrowed();

    const answers = [
      await read.listIssues(TOKEN, FILTER),
      await read.getIssue(TOKEN, 3),
    ];

    expect([answers, calls]).toEqual([
      [
        { ok: false, failure: "not_allowed" },
        { ok: false, failure: "not_allowed" },
      ],
      [],
    ]);
  });

  test("returns a pull request that is not found as not found", async () => {
    const { read } = narrowed(null);

    expect(await read.getPullRequest(TOKEN, 7)).toEqual({
      ok: false,
      failure: "not_found",
    });
  });
});

describe("a run that may only read", () => {
  test("returns the whole conversation, with nothing withheld", async () => {
    const { read } = setUp();

    const value = valueOf(await read.getPullRequest(TOKEN, 7));

    expect([
      value.comments.length,
      value.withheldComments,
      value.notice,
    ]).toEqual([1, undefined, undefined]);
  });
});

describe("isLimitedToOnePullRequest", () => {
  test("is false for a run that is not narrowed", () => {
    const { read } = setUp();

    expect(read.isLimitedToOnePullRequest(TOKEN)).toBe(false);
  });

  test("is true for a run that may run code", () => {
    const { read } = setUp({}, NARROWED);

    expect(read.isLimitedToOnePullRequest(TOKEN)).toBe(true);
  });

  test("is false for a token with no session, so that the call tells why", () => {
    const { read } = setUp({}, { ok: false, reason: "unknown_session" });

    expect(read.isLimitedToOnePullRequest(TOKEN)).toBe(false);
  });

  test("hands the token to the sessions", () => {
    const { read, peeked } = setUp();
    read.isLimitedToOnePullRequest(TOKEN);

    expect(peeked).toEqual([TOKEN]);
  });

  test("does not count as a call", () => {
    const { read, tokens } = setUp();
    read.isLimitedToOnePullRequest(TOKEN);

    expect(tokens).toEqual([]);
  });
});
