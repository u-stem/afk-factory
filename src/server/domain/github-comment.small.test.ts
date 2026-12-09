import { describe, expect, test } from "bun:test";

import {
  AUTO_REPLY_MARKER,
  type GithubCommentContent,
  type GithubCommentMeta,
  type GithubPullRequestComments,
  INTAKE_QUIET_PERIOD_MS,
  isQuiet,
  judgeBody,
  judgeComment,
  judgePullRequest,
  sortOldestFirst,
  toGithubEntry,
} from "@/server/domain/github-comment";

const ENABLED_AT = new Date("2026-12-09T01:00:00.000Z");
const WRITTEN_AT = new Date("2026-12-09T02:00:00.000Z");
const HEAD = "a".repeat(40);
const ME = { kind: "user", id: "U_me" } as const;

function meta(overrides: Partial<GithubCommentMeta> = {}): GithubCommentMeta {
  return {
    kind: "issue_comment",
    id: "IC_1",
    databaseId: 11,
    createdAt: WRITTEN_AT,
    updatedAt: WRITTEN_AT,
    author: ME,
    editor: null,
    state: null,
    isMinimized: false,
    createdViaEmail: false,
    thread: null,
    ...overrides,
  };
}

function pullRequest(
  overrides: Partial<GithubPullRequestComments["pullRequest"]> = {},
): GithubPullRequestComments {
  return {
    viewerId: "U_me",
    pullRequest: { author: ME, headSha: HEAD, state: "OPEN", ...overrides },
    comments: [],
    truncated: false,
  };
}

describe("judgePullRequest", () => {
  test("accepts an open pull request that the viewer created and whose head is the pushed commit", () => {
    expect(judgePullRequest(pullRequest(), HEAD)).toEqual({ ok: true });
  });

  test.each(["MERGED", "CLOSED"])(
    "refuses a pull request that is %s",
    (state) => {
      expect(judgePullRequest(pullRequest({ state }), HEAD)).toEqual({
        ok: false,
        reason: "not_open",
      });
    },
  );

  test("refuses a pull request that another user created", () => {
    expect(
      judgePullRequest(
        pullRequest({ author: { kind: "user", id: "U_other" } }),
        HEAD,
      ),
    ).toEqual({ ok: false, reason: "not_own" });
  });

  test("refuses a pull request that a non-user created", () => {
    expect(
      judgePullRequest(pullRequest({ author: { kind: "other" } }), HEAD),
    ).toEqual({ ok: false, reason: "not_own" });
  });

  test("refuses a pull request whose head is not the pushed commit", () => {
    expect(judgePullRequest(pullRequest(), "b".repeat(40))).toEqual({
      ok: false,
      reason: "head_changed",
    });
  });

  test("refuses a pull request when the pushed commit is not known", () => {
    expect(judgePullRequest(pullRequest(), null)).toEqual({
      ok: false,
      reason: "head_changed",
    });
  });
});

describe("judgeComment", () => {
  function judge(overrides: Partial<GithubCommentMeta>) {
    return judgeComment(meta(overrides), "U_me", ENABLED_AT);
  }

  test("takes the comment that the viewer wrote after the receipt was enabled", () => {
    expect(judge({})).toEqual({ verdict: "candidate" });
  });

  test("takes a comment that the viewer edited", () => {
    expect(judge({ editor: ME })).toEqual({ verdict: "candidate" });
  });

  test("takes a comment that was written at the moment of enabling", () => {
    expect(judge({ createdAt: ENABLED_AT })).toEqual({ verdict: "candidate" });
  });

  test("takes a submitted review comment", () => {
    expect(judge({ kind: "review_comment", state: "SUBMITTED" })).toEqual({
      verdict: "candidate",
    });
  });

  test.each(["COMMENTED", "APPROVED", "CHANGES_REQUESTED", "DISMISSED"])(
    "takes a review in the state %s",
    (state) => {
      expect(judge({ kind: "review", state })).toEqual({
        verdict: "candidate",
      });
    },
  );

  test.each([
    ["another user", { author: { kind: "user", id: "U_other" } }, "author"],
    ["a non-user", { author: { kind: "other" } }, "author"],
    [
      "another user as the editor",
      { editor: { kind: "user", id: "U_x" } },
      "editor",
    ],
    ["a non-user as the editor", { editor: { kind: "other" } }, "editor"],
    [
      "a review comment that is pending",
      { kind: "review_comment", state: "PENDING" },
      "draft",
    ],
    [
      "a review comment without a state",
      { kind: "review_comment", state: null },
      "draft",
    ],
    ["a review that is pending", { kind: "review", state: "PENDING" }, "draft"],
    ["a minimized comment", { isMinimized: true }, "minimized"],
    ["a comment created via email", { createdViaEmail: true }, "email"],
    [
      "a comment written before the receipt was enabled",
      { createdAt: new Date(ENABLED_AT.getTime() - 1) },
      "before_enabled",
    ],
  ] as const)("ignores %s", (_case, overrides, gate) => {
    expect(judge(overrides)).toEqual({ verdict: "ignored", gate });
  });

  test("marks the comment of a resolved thread", () => {
    expect(
      judge({
        kind: "review_comment",
        state: "SUBMITTED",
        thread: { id: "PRRT_1", resolved: true },
      }),
    ).toEqual({ verdict: "resolved" });
  });

  test("takes the comment of a thread that is not resolved", () => {
    expect(
      judge({
        kind: "review_comment",
        state: "SUBMITTED",
        thread: { id: "PRRT_1", resolved: false },
      }),
    ).toEqual({ verdict: "candidate" });
  });

  test("ignores the comment of someone else even when its thread is resolved", () => {
    expect(
      judge({
        author: { kind: "user", id: "U_other" },
        thread: { id: "PRRT_1", resolved: true },
      }),
    ).toEqual({ verdict: "ignored", gate: "author" });
  });
});

describe("judgeBody", () => {
  test.each([
    ["a body", "Rename it.", "ok"],
    ["an empty body", "", "empty"],
    ["a body of blanks", " \n\t", "empty"],
    ["the mark of a reply", AUTO_REPLY_MARKER, "auto_reply"],
    ["a reply of the factory", `${AUTO_REPLY_MARKER}\nDone.`, "auto_reply"],
    [
      "a reply with blanks before the mark",
      `  \n${AUTO_REPLY_MARKER} Done.`,
      "auto_reply",
    ],
    ["the mark in the middle of a body", `See ${AUTO_REPLY_MARKER}`, "ok"],
  ] as const)("judges %s", (_case, body, expected) => {
    expect(judgeBody(body)).toBe(expected);
  });
});

describe("isQuiet", () => {
  const NOW = new Date("2026-12-09T03:00:00.000Z");

  test("is quiet when there is no candidate", () => {
    expect(isQuiet([], NOW)).toBe(true);
  });

  test("is quiet when the newest update is two minutes old", () => {
    expect(
      isQuiet(
        [{ updatedAt: new Date(NOW.getTime() - INTAKE_QUIET_PERIOD_MS) }],
        NOW,
      ),
    ).toBe(true);
  });

  test("is not quiet when the newest update is a millisecond younger", () => {
    expect(
      isQuiet(
        [{ updatedAt: new Date(NOW.getTime() - INTAKE_QUIET_PERIOD_MS + 1) }],
        NOW,
      ),
    ).toBe(false);
  });

  test("is not quiet when only one of the candidates is young", () => {
    expect(
      isQuiet(
        [
          { updatedAt: new Date(NOW.getTime() - INTAKE_QUIET_PERIOD_MS * 5) },
          { updatedAt: NOW },
        ],
        NOW,
      ),
    ).toBe(false);
  });
});

describe("sortOldestFirst", () => {
  test("sorts by the time of writing, oldest first", () => {
    const sorted = sortOldestFirst([
      meta({ id: "b", createdAt: new Date(2000) }),
      meta({ id: "a", createdAt: new Date(3000) }),
      meta({ id: "c", createdAt: new Date(1000) }),
    ]);

    expect(sorted.map((comment) => comment.id)).toEqual(["c", "b", "a"]);
  });

  test("sorts the same time by the ID", () => {
    const sorted = sortOldestFirst([meta({ id: "b" }), meta({ id: "a" })]);

    expect(sorted.map((comment) => comment.id)).toEqual(["a", "b"]);
  });

  test("does not change the list that it was given", () => {
    const list = [meta({ id: "b" }), meta({ id: "a" })];

    sortOldestFirst(list);

    expect(list.map((comment) => comment.id)).toEqual(["b", "a"]);
  });
});

describe("toGithubEntry", () => {
  const content: GithubCommentContent = {
    kind: "review_comment",
    id: "PRRC_1",
    updatedAt: WRITTEN_AT,
    body: "Rename it.",
    path: "src/a.ts",
    line: 12,
    originalLine: 10,
    startLine: 9,
    diffHunk: "@@ -1 +1 @@",
    commitOid: "abc",
    outdated: true,
  };

  test("takes the text and the position from the content and the IDs from the marks", () => {
    expect(
      toGithubEntry(
        meta({
          kind: "review_comment",
          id: "PRRC_1",
          databaseId: 77,
          thread: { id: "PRRT_1", resolved: false },
        }),
        content,
        "entry-1",
      ),
    ).toEqual({
      id: "entry-1",
      kind: "review_comment",
      body: "Rename it.",
      github: {
        nodeId: "PRRC_1",
        databaseId: 77,
        threadNodeId: "PRRT_1",
        path: "src/a.ts",
        line: 12,
        originalLine: 10,
        startLine: 9,
        diffHunk: "@@ -1 +1 @@",
        commitOid: "abc",
        outdated: true,
        commentedAt: WRITTEN_AT,
      },
    });
  });

  test("has no thread for a comment outside a review thread", () => {
    expect(
      toGithubEntry(meta(), { ...content, kind: "issue_comment" }, "entry-1")
        .github.threadNodeId,
    ).toBeNull();
  });
});
