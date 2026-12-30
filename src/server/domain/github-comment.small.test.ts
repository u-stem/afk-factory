import { describe, expect, test } from "bun:test";

import {
  FACTORY_POST_MARKER,
  type GithubCommentContent,
  type GithubCommentMeta,
  type GithubPullRequestComments,
  hasFactoryMarker,
  INTAKE_QUIET_PERIOD_MS,
  isFactoryPost,
  isInForeignThread,
  isQuiet,
  judgeBody,
  judgeComment,
  judgeContent,
  judgePullRequest,
  keepPositionOfPushedCommit,
  sortOldestFirst,
  toGithubEntry,
} from "@/server/domain/github-comment";

const ENABLED_AT = new Date("2026-12-09T01:00:00.000Z");
const NO_FACTORY_NODES: ReadonlySet<string> = new Set();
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

function pullRequest(
  overrides: Partial<GithubPullRequestComments["pullRequest"]> = {},
): GithubPullRequestComments {
  return {
    viewerId: "U_me",
    pullRequest: {
      id: "PR_1",
      author: ME,
      headSha: HEAD,
      state: "OPEN",
      ...overrides,
    },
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
    return judgeComment(meta(overrides), "U_me", ENABLED_AT, NO_FACTORY_NODES);
  }

  test("takes the comment that the viewer wrote after the receipt was enabled", () => {
    expect(judge({})).toEqual({ verdict: "candidate" });
  });

  test("takes a comment that the viewer edited", () => {
    expect(judge({ editor: ME })).toEqual({ verdict: "candidate" });
  });

  test("takes a comment that the viewer edited and whose edit time is known", () => {
    expect(judge({ editor: ME, lastEditedAt: WRITTEN_AT })).toEqual({
      verdict: "candidate",
    });
  });

  test("ignores a comment that has an edit time but no known editor", () => {
    expect(judge({ editor: null, lastEditedAt: WRITTEN_AT })).toEqual({
      verdict: "ignored",
      gate: "editor",
    });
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
        thread: {
          id: "PRRT_1",
          rootId: "PRRC_root",
          resolved: true,
          authors: [{ kind: "user", id: "U_me" }],
        },
      }),
    ).toEqual({ verdict: "resolved" });
  });

  test("takes the comment of a thread that is not resolved", () => {
    expect(
      judge({
        kind: "review_comment",
        state: "SUBMITTED",
        thread: {
          id: "PRRT_1",
          rootId: "PRRC_root",
          resolved: false,
          authors: [{ kind: "user", id: "U_me" }],
        },
      }),
    ).toEqual({ verdict: "candidate" });
  });

  test("ignores the comment of someone else even when its thread is resolved", () => {
    expect(
      judge({
        author: { kind: "user", id: "U_other" },
        thread: {
          id: "PRRT_1",
          rootId: "PRRC_root",
          resolved: true,
          authors: [{ kind: "user", id: "U_me" }],
        },
      }),
    ).toEqual({ verdict: "ignored", gate: "author" });
  });
});

describe("the review that the factory wrote", () => {
  const FACTORY = new Set(["PRR_1", "PRRC_root"]);

  function judgeWith(overrides: Partial<GithubCommentMeta>) {
    return judgeComment(meta(overrides), "U_me", ENABLED_AT, FACTORY);
  }

  const inThread = (rootId: string | null) => ({
    id: "PRRT_1",
    rootId,
    resolved: false,
    authors: [ME],
  });

  test("does not take the review itself, by its id", () => {
    expect(
      judgeWith({ id: "PRR_1", kind: "review", state: "COMMENTED" }),
    ).toEqual({ verdict: "review_thread" });
  });

  test("does not take the comment of the review, by its id", () => {
    expect(
      judgeWith({
        id: "PRRC_root",
        kind: "review_comment",
        state: "SUBMITTED",
        thread: inThread("PRRC_root"),
      }),
    ).toEqual({ verdict: "review_thread" });
  });

  test("does not take a reply of the user under a comment of the review", () => {
    expect(
      judgeWith({
        id: "PRRC_reply",
        kind: "review_comment",
        state: "SUBMITTED",
        thread: inThread("PRRC_root"),
      }),
    ).toEqual({ verdict: "review_thread" });
  });

  test("does not take a reply under a comment of the review when the thread is resolved", () => {
    expect(
      judgeWith({
        id: "PRRC_reply",
        kind: "review_comment",
        state: "SUBMITTED",
        thread: { ...inThread("PRRC_root"), resolved: true },
      }),
    ).toEqual({ verdict: "review_thread" });
  });

  test("takes a comment of a thread whose first comment is not of the factory", () => {
    expect(
      judgeWith({
        id: "PRRC_own",
        kind: "review_comment",
        state: "SUBMITTED",
        thread: inThread("PRRC_other"),
      }),
    ).toEqual({ verdict: "candidate" });
  });

  test("does not decide a comment of a thread whose first comment is not known", () => {
    expect(
      judgeWith({
        id: "PRRC_own",
        kind: "review_comment",
        state: "SUBMITTED",
        thread: inThread(null),
      }),
    ).toEqual({ verdict: "ignored", gate: "thread_root" });
  });

  test("still ignores the comment that another user wrote under the review", () => {
    expect(
      judgeComment(
        meta({
          id: "PRRC_reply",
          kind: "review_comment",
          state: "SUBMITTED",
          author: { kind: "user", id: "U_other" },
          thread: inThread("PRRC_root"),
        }),
        "U_me",
        ENABLED_AT,
        FACTORY,
      ),
    ).toEqual({ verdict: "ignored", gate: "author" });
  });
});

describe("a thread that someone else wrote in", () => {
  const OTHER = { kind: "user", id: "U_other" } as const;

  function judgeInThread(
    thread: GithubCommentMeta["thread"],
    overrides: Partial<GithubCommentMeta> = {},
  ) {
    return judgeComment(
      meta({
        kind: "review_comment",
        state: "SUBMITTED",
        thread,
        ...overrides,
      }),
      "U_me",
      ENABLED_AT,
      NO_FACTORY_NODES,
    );
  }

  test("takes the comment of the viewer in a thread where another user wrote too", () => {
    expect(
      judgeInThread({
        id: "PRRT_1",
        rootId: "PRRC_root",
        resolved: false,
        authors: [ME, OTHER],
      }),
    ).toEqual({ verdict: "candidate" });
  });

  test("takes the comment of the viewer in a thread that another user started", () => {
    expect(
      judgeInThread({
        id: "PRRT_1",
        rootId: "PRRC_root",
        resolved: false,
        authors: [OTHER, ME],
      }),
    ).toEqual({ verdict: "candidate" });
  });

  test("takes the comment of the viewer in a thread where a non-user wrote too", () => {
    expect(
      judgeInThread({
        id: "PRRT_1",
        rootId: "PRRC_root",
        resolved: false,
        authors: [ME, { kind: "other" }],
      }),
    ).toEqual({ verdict: "candidate" });
  });

  test("ignores the comment of another user in the same thread at the gate of the author", () => {
    expect(
      judgeInThread(
        {
          id: "PRRT_1",
          rootId: "PRRC_root",
          resolved: false,
          authors: [ME, OTHER],
        },
        { author: OTHER },
      ),
    ).toEqual({ verdict: "ignored", gate: "author" });
  });

  test("ignores the comment of a non-user in the same thread at the gate of the author", () => {
    expect(
      judgeInThread(
        {
          id: "PRRT_1",
          rootId: "PRRC_root",
          resolved: false,
          authors: [ME, { kind: "other" }],
        },
        { author: { kind: "other" } },
      ),
    ).toEqual({ verdict: "ignored", gate: "author" });
  });

  test("still marks the comment of the viewer in a resolved thread as resolved", () => {
    expect(
      judgeInThread({
        id: "PRRT_1",
        rootId: "PRRC_root",
        resolved: true,
        authors: [OTHER, ME],
      }),
    ).toEqual({ verdict: "resolved" });
  });

  test("takes the comment of a thread that only the viewer wrote in", () => {
    expect(
      judgeInThread({
        id: "PRRT_1",
        rootId: "PRRC_root",
        resolved: false,
        authors: [ME, ME],
      }),
    ).toEqual({ verdict: "candidate" });
  });
});

describe("a thread whose first comment cannot be read", () => {
  test("is ignored at the gate of the thread root and not recorded", () => {
    expect(
      judgeComment(
        meta({
          kind: "review_comment",
          state: "SUBMITTED",
          thread: {
            id: "PRRT_1",
            rootId: null,
            resolved: false,
            authors: [ME],
          },
        }),
        "U_me",
        ENABLED_AT,
        NO_FACTORY_NODES,
      ),
    ).toEqual({ verdict: "ignored", gate: "thread_root" });
  });

  test("is ignored even when the thread is resolved", () => {
    expect(
      judgeComment(
        meta({
          kind: "review_comment",
          state: "SUBMITTED",
          thread: { id: "PRRT_1", rootId: null, resolved: true, authors: [ME] },
        }),
        "U_me",
        ENABLED_AT,
        NO_FACTORY_NODES,
      ),
    ).toEqual({ verdict: "ignored", gate: "thread_root" });
  });

  test("does not hide a conversation comment, which has no thread", () => {
    expect(judgeComment(meta(), "U_me", ENABLED_AT, NO_FACTORY_NODES)).toEqual({
      verdict: "candidate",
    });
  });
});

describe("isInForeignThread", () => {
  const OTHER = { kind: "user", id: "U_other" } as const;

  function inThread(
    authors: readonly GithubCommentMeta["author"][],
    rootId: string | null,
    id = "PRRC_1",
  ) {
    return meta({
      kind: "review_comment",
      id,
      state: "SUBMITTED",
      thread: { id: "PRRT_1", rootId, resolved: false, authors },
    });
  }

  test("is true for a reply of the viewer in a thread that someone else started", () => {
    expect(isInForeignThread(inThread([OTHER, ME], "PRRC_0"), "U_me")).toBe(
      true,
    );
  });

  test("is true for a reply of the viewer in a thread that the viewer started and someone else wrote in", () => {
    expect(isInForeignThread(inThread([ME, OTHER, ME], "PRRC_0"), "U_me")).toBe(
      true,
    );
  });

  test("is true when a non-user wrote in the thread", () => {
    expect(
      isInForeignThread(inThread([{ kind: "other" }, ME], "PRRC_0"), "U_me"),
    ).toBe(true);
  });

  test("is false for the first comment of the viewer, even when someone else replied", () => {
    expect(
      isInForeignThread(inThread([ME, OTHER], "PRRC_1", "PRRC_1"), "U_me"),
    ).toBe(false);
  });

  test("is false in a thread that only the viewer wrote in", () => {
    expect(isInForeignThread(inThread([ME, ME], "PRRC_0"), "U_me")).toBe(false);
  });

  test("is false for a comment outside a review thread", () => {
    expect(isInForeignThread(meta(), "U_me")).toBe(false);
  });
});

describe("judgeContent", () => {
  const OTHER = { kind: "user", id: "U_other" } as const;

  test("takes a body that nobody edited and that is not minimized", () => {
    expect(judgeContent({ editor: null, isMinimized: false }, "U_me")).toBe(
      "ok",
    );
  });

  test("takes a body that the viewer edited", () => {
    expect(judgeContent({ editor: ME, isMinimized: false }, "U_me")).toBe("ok");
  });

  test.each([
    ["another user", OTHER],
    ["a non-user", { kind: "other" }],
  ] as const)("refuses a body that %s edited", (_case, editor) => {
    expect(judgeContent({ editor, isMinimized: false }, "U_me")).toBe("editor");
  });

  test("refuses a body that is minimized", () => {
    expect(judgeContent({ editor: null, isMinimized: true }, "U_me")).toBe(
      "minimized",
    );
  });
});

describe("keepPositionOfPushedCommit", () => {
  const PUSHED = "a".repeat(40);
  const positioned: GithubCommentContent = {
    kind: "review_comment",
    id: "PRRC_1",
    updatedAt: WRITTEN_AT,
    editor: null,
    isMinimized: false,
    body: "Rename it.",
    path: "src/a.ts",
    line: 12,
    originalLine: 10,
    startLine: 9,
    diffHunk: "@@ -1 +1 @@",
    commitOid: PUSHED,
    outdated: false,
  };

  test("keeps the content whose commit the factory pushed", () => {
    expect(
      keepPositionOfPushedCommit(positioned, new Set([PUSHED]), false),
    ).toEqual(positioned);
  });

  test("drops the path of a comment on a commit that the factory did not push", () => {
    expect(
      keepPositionOfPushedCommit(positioned, new Set(["b".repeat(40)]), false)
        .path,
    ).toBeNull();
  });

  test("drops the diff hunk of a comment on a commit that the factory did not push", () => {
    expect(
      keepPositionOfPushedCommit(positioned, new Set(["b".repeat(40)]), false)
        .diffHunk,
    ).toBeNull();
  });

  test("keeps the body and the lines of a comment on a commit that the factory did not push", () => {
    expect(
      keepPositionOfPushedCommit(positioned, new Set(), false),
    ).toMatchObject({
      body: "Rename it.",
      line: 12,
      originalLine: 10,
      startLine: 9,
    });
  });

  test("drops the path and the diff hunk of a comment without a commit", () => {
    expect(
      keepPositionOfPushedCommit(
        { ...positioned, commitOid: null },
        new Set([PUSHED]),
        false,
      ),
    ).toMatchObject({ path: null, diffHunk: null });
  });
});

describe("keepPositionOfPushedCommit in a thread that someone else wrote in", () => {
  const PUSHED = "a".repeat(40);
  const positioned: GithubCommentContent = {
    kind: "review_comment",
    id: "PRRC_1",
    updatedAt: WRITTEN_AT,
    editor: null,
    isMinimized: false,
    body: "OK, please do that.",
    path: "src/a.ts",
    line: 12,
    originalLine: 10,
    startLine: 9,
    diffHunk: "@@ -1 +1 @@",
    commitOid: PUSHED,
    outdated: false,
  };

  test("keeps the place of a comment on a commit that the factory pushed", () => {
    expect(
      keepPositionOfPushedCommit(positioned, new Set([PUSHED]), true),
    ).toEqual(positioned);
  });

  test("drops the lines of a comment on a commit that the factory did not push", () => {
    expect(
      keepPositionOfPushedCommit(positioned, new Set(), true),
    ).toMatchObject({ line: null, originalLine: null, startLine: null });
  });

  test("drops the path and the diff hunk of a comment on a commit that the factory did not push", () => {
    expect(
      keepPositionOfPushedCommit(positioned, new Set(), true),
    ).toMatchObject({ path: null, diffHunk: null });
  });

  test("keeps the body of a comment on a commit that the factory did not push", () => {
    expect(keepPositionOfPushedCommit(positioned, new Set(), true).body).toBe(
      "OK, please do that.",
    );
  });

  test("drops the whole place of a comment without a commit", () => {
    expect(
      keepPositionOfPushedCommit(
        { ...positioned, commitOid: null },
        new Set([PUSHED]),
        true,
      ),
    ).toMatchObject({ path: null, line: null, diffHunk: null });
  });
});

describe("hasFactoryMarker", () => {
  test.each([
    ["the hidden marker", `${FACTORY_POST_MARKER}\nDone.`],
    ["the hidden marker after blanks", `\n  ${FACTORY_POST_MARKER}`],
    ["the marker of the former name", "<!-- afk-factory -->\nDone."],
    [
      "the old first line, which posts on GitHub still carry",
      "[自動返信]\nDone.",
    ],
  ] as const)("is true for %s", (_case, body) => {
    expect(hasFactoryMarker(body)).toBe(true);
  });

  test.each([
    ["a plain body", "Rename it."],
    ["a marker in the middle", `See ${FACTORY_POST_MARKER}`],
    ["a quote of the marker", `> ${FACTORY_POST_MARKER}`],
    ["another HTML comment", "<!-- afktory-review:p -->"],
    [
      "another HTML comment of the former name",
      "<!-- afk-factory-review:p -->",
    ],
    ["an empty body", ""],
  ] as const)("is false for %s", (_case, body) => {
    expect(hasFactoryMarker(body)).toBe(false);
  });
});

describe("isFactoryPost", () => {
  test.each([
    ["the hidden marker", `${FACTORY_POST_MARKER}\nDone.`],
    ["the old first line", "[自動返信]\nDone."],
  ] as const)(
    "is true for the viewer's post that starts with %s",
    (_case, body) => {
      expect(isFactoryPost({ authorIsViewer: true, body })).toBe(true);
    },
  );

  test.each([
    ["the hidden marker", `${FACTORY_POST_MARKER}\nDone.`],
    ["the old first line", "[自動返信]\nDone."],
  ] as const)(
    "is false for the post of someone else that starts with %s",
    (_case, body) => {
      expect(isFactoryPost({ authorIsViewer: false, body })).toBe(false);
    },
  );

  test("is false for a plain post of the viewer", () => {
    expect(isFactoryPost({ authorIsViewer: true, body: "Rename it." })).toBe(
      false,
    );
  });
});

describe("judgeBody", () => {
  test.each([
    ["a body", "Rename it.", "ok"],
    ["an empty body", "", "empty"],
    ["a body of blanks", " \n\t", "empty"],
    ["the mark of a post", FACTORY_POST_MARKER, "auto_reply"],
    ["a reply of the factory", `${FACTORY_POST_MARKER}\nDone.`, "auto_reply"],
    [
      "a reply with blanks before the mark",
      `  \n${FACTORY_POST_MARKER} Done.`,
      "auto_reply",
    ],
    [
      "a reply that starts with the old first line",
      "[自動返信]\nDone.",
      "auto_reply",
    ],
    ["the mark in the middle of a body", `See ${FACTORY_POST_MARKER}`, "ok"],
    ["the old first line in the middle of a body", "See [自動返信]", "ok"],
  ] as const)("judges %s", (_case, body, expected) => {
    expect(judgeBody(body)).toBe(expected);
  });

  test.each([
    ["a quote at the start", "> Rename it.\nDo that."],
    ["a quote after other lines", "Look:\n> Rename it."],
    ["a quote after blanks", "Look:\n   > Rename it."],
    ["a quote after a tab", "Look:\n\t> Rename it."],
    ["a quote after a Windows line break", "Look:\r\n> Rename it."],
    ["only a quote", "> Rename it."],
  ] as const)("takes %s as the whole body", (_case, body) => {
    expect(judgeBody(body)).toBe("ok");
  });

  test.each([
    ["a sign in the middle of a line", "a > b"],
    ["an arrow", "x => y"],
    ["a sign after text on a line", "Rename it > now"],
  ] as const)("takes %s", (_case, body) => {
    expect(judgeBody(body)).toBe("ok");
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
    editor: null,
    isMinimized: false,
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
          thread: {
            id: "PRRT_1",
            rootId: "PRRC_root",
            resolved: false,
            authors: [{ kind: "user", id: "U_me" }],
          },
        }),
        content,
        "entry-1",
        false,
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
        inForeignThread: false,
        commentedAt: WRITTEN_AT,
      },
    });
  });

  test("keeps the fact that the comment replies in a thread that someone else wrote in", () => {
    expect(
      toGithubEntry(meta(), content, "entry-1", true).github.inForeignThread,
    ).toBe(true);
  });

  test("has no thread for a comment outside a review thread", () => {
    expect(
      toGithubEntry(
        meta(),
        { ...content, kind: "issue_comment" },
        "entry-1",
        false,
      ).github.threadNodeId,
    ).toBeNull();
  });
});
