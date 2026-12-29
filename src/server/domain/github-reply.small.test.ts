import { describe, expect, test } from "bun:test";

import { FACTORY_POST_MARKER, judgeBody } from "@/server/domain/github-comment";
import {
  canRetryResolve,
  composeFindingAnswers,
  composeReply,
  countThreadResolves,
  FAILURE_NOTICE,
  type FindingAnswer,
  isReplyPostDue,
  isReplyPostReason,
  isReplyPostState,
  isThreadResolveReason,
  isThreadResolveState,
  packFindingAnswers,
  REPLY_COMMENT_MAX_LENGTH,
  REPLY_FOOTER,
  replyHead,
  replyLink,
  type ReplyPost,
  resolvesThread,
  type ThreadResolve,
  trustedCommentUrl,
} from "@/server/domain/github-reply";
import {
  MAX_POST_ATTEMPTS,
  POST_RETRY_DELAY_MS,
} from "@/server/domain/post-attempt";

const SHA = "0123456789abcdef0123456789abcdef01234567";

describe("composeReply", () => {
  test("writes the marker first and the short commit in a fix", () => {
    expect(
      composeReply({
        kind: "fix",
        commitSha: SHA,
        replyLink: null,
        body: "色を変えました。",
      }),
    ).toBe(
      `${FACTORY_POST_MARKER}\n**✅ 対応しました** ― ${SHA}\n\n色を変えました。\n\n${REPLY_FOOTER}`,
    );
  });

  test("writes the answer line for an answer", () => {
    expect(
      composeReply({
        kind: "answer",
        commitSha: null,
        replyLink: null,
        body: "理由は次のとおりです。",
      }),
    ).toBe(
      `${FACTORY_POST_MARKER}\n**💬 質問に回答します**\n\n理由は次のとおりです。\n\n${REPLY_FOOTER}`,
    );
  });

  test("writes the decline line for a decline", () => {
    expect(
      composeReply({
        kind: "decline",
        commitSha: null,
        replyLink: null,
        body: "方針に合わないためです。",
      }),
    ).toBe(
      `${FACTORY_POST_MARKER}\n**↩️ 対応を見送りました**\n\n方針に合わないためです。\n\n${REPLY_FOOTER}`,
    );
  });

  test("adds the line of the comment that it answers", () => {
    expect(
      composeReply({
        kind: "answer",
        commitSha: null,
        replyLink: "https://github.com/o/r/pull/3#issuecomment-9",
        body: "はい。",
      }),
    ).toBe(
      `${FACTORY_POST_MARKER}\n**💬 質問に回答します**\n返信先: https://github.com/o/r/pull/3#issuecomment-9\n\nはい。\n\n${REPLY_FOOTER}`,
    );
  });

  test("writes the body as it is, without a quote", () => {
    expect(
      composeReply({
        kind: "answer",
        commitSha: null,
        replyLink: null,
        body: "- a\n- b\n\n```ts\nconst a = 1;\n```",
      }),
    ).toBe(
      `${FACTORY_POST_MARKER}\n**💬 質問に回答します**\n\n- a\n- b\n\n\`\`\`ts\nconst a = 1;\n\`\`\`\n\n${REPLY_FOOTER}`,
    );
  });

  test("writes only the frame and the footer when the body is empty", () => {
    expect(
      composeReply({
        kind: "answer",
        commitSha: null,
        replyLink: null,
        body: "",
      }),
    ).toBe(
      `${FACTORY_POST_MARKER}\n**💬 質問に回答します**\n\n${REPLY_FOOTER}`,
    );
  });

  test("refuses a fix without a commit", () => {
    expect(
      composeReply({
        kind: "fix",
        commitSha: null,
        replyLink: null,
        body: "x",
      }),
    ).toBeUndefined();
  });

  test("refuses a fix whose commit is not a full hexadecimal SHA", () => {
    expect(
      composeReply({
        kind: "fix",
        commitSha: "abc`@user",
        replyLink: null,
        body: "x",
      }),
    ).toBeUndefined();
  });

  test("starts the failure notice with the hidden marker and ends it with the footer", () => {
    expect(FAILURE_NOTICE).toBe(
      `${FACTORY_POST_MARKER}\n**❌ 対応できませんでした**\n\nPR は変わっていません。\n\n${REPLY_FOOTER}`,
    );
  });

  test("does not write the visible first line of the older posts", () => {
    expect(
      composeReply({
        kind: "answer",
        commitSha: null,
        replyLink: null,
        body: "はい。",
      }),
    ).not.toContain("[自動返信]");
  });

  test("words the footer of a reply and the marker as fixed", () => {
    expect([FACTORY_POST_MARKER, REPLY_FOOTER]).toEqual([
      "<!-- afk-factory -->",
      "<sub>AFK Factory による自動の返信です</sub>",
    ]);
  });
});

describe("replyHead", () => {
  test("writes the whole commit outside of a code span for a fix, so that GitHub links it", () => {
    expect(replyHead("fix", SHA)).toBe(`**✅ 対応しました** ― ${SHA}`);
  });

  test("refuses a fix without a commit", () => {
    expect(replyHead("fix", null)).toBeUndefined();
  });

  test("writes the answer line for an answer, with no commit", () => {
    expect(replyHead("answer", null)).toBe("**💬 質問に回答します**");
  });

  test("writes the decline line for a decline", () => {
    expect(replyHead("decline", null)).toBe("**↩️ 対応を見送りました**");
  });
});

const FIX_ANSWER: FindingAnswer = {
  id: "f1",
  label: "must",
  title: "Null check",
  head: `**✅ 対応しました** ― ${SHA}`,
  body: "null を弾きました。",
};

const QUESTION_ANSWER: FindingAnswer = {
  id: "f2",
  label: "q",
  title: "Why a map?",
  head: "**💬 質問に回答します**",
  body: "順序が要らないためです。",
};

const REVIEW_LINK = "https://github.com/o/r/pull/3#pullrequestreview-55";

describe("composeFindingAnswers", () => {
  test("bundles the answers in the frame, in the order given", () => {
    expect(
      composeFindingAnswers({
        reviewLink: REVIEW_LINK,
        answers: [FIX_ANSWER, QUESTION_ANSWER],
      }),
    ).toBe(
      [
        FACTORY_POST_MARKER,
        "レビューの本文に書いた指摘に回答します。",
        `返信先: ${REVIEW_LINK}`,
        "",
        "**[MUST]** Null check",
        `**✅ 対応しました** ― ${SHA}`,
        "",
        "null を弾きました。",
        "",
        "**[Q]** Why a map?",
        "**💬 質問に回答します**",
        "",
        "順序が要らないためです。",
        "",
        REPLY_FOOTER,
      ].join("\n"),
    );
  });

  test("leaves out the link line when the review has no trusted link", () => {
    expect(
      composeFindingAnswers({ reviewLink: null, answers: [QUESTION_ANSWER] }),
    ).not.toContain("返信先:");
  });

  test("writes only the headline of a finding with no title", () => {
    expect(
      composeFindingAnswers({
        reviewLink: null,
        answers: [{ ...QUESTION_ANSWER, title: "" }],
      }).split("\n")[3],
    ).toBe("**[Q]**");
  });

  test("leaves out the blank line and the body of an empty answer", () => {
    expect(
      composeFindingAnswers({
        reviewLink: null,
        answers: [{ ...QUESTION_ANSWER, body: "" }],
      }),
    ).toBe(
      [
        FACTORY_POST_MARKER,
        "レビューの本文に書いた指摘に回答します。",
        "",
        "**[Q]** Why a map?",
        "**💬 質問に回答します**",
        "",
        REPLY_FOOTER,
      ].join("\n"),
    );
  });

  test("is a post of the factory that the receipt leaves alone", () => {
    expect(
      judgeBody(
        composeFindingAnswers({ reviewLink: null, answers: [FIX_ANSWER] }),
      ),
    ).toBe("auto_reply");
  });
});

describe("packFindingAnswers", () => {
  const big = (id: string): FindingAnswer => ({
    ...FIX_ANSWER,
    id,
    body: "a".repeat(25_000),
  });

  test("puts all the answers in one comment when they fit", () => {
    expect(
      packFindingAnswers({
        reviewLink: null,
        answers: [FIX_ANSWER, QUESTION_ANSWER],
      }).map((comment) => comment.ids),
    ).toEqual([["f1", "f2"]]);
  });

  test("starts a new comment before the length limit of a comment", () => {
    expect(
      packFindingAnswers({
        reviewLink: null,
        answers: [big("a"), big("b"), big("c")],
      }).map((comment) => comment.ids),
    ).toEqual([["a", "b"], ["c"]]);
  });

  test("keeps every comment within the limit", () => {
    expect(
      packFindingAnswers({
        reviewLink: REVIEW_LINK,
        answers: [big("a"), big("b"), big("c")],
      }).every((comment) => comment.text.length <= REPLY_COMMENT_MAX_LENGTH),
    ).toBe(true);
  });

  test("keeps the text of each comment the same as the one composed from its answers", () => {
    expect(
      packFindingAnswers({
        reviewLink: null,
        answers: [big("a"), big("b"), big("c")],
      })[1]?.text,
    ).toBe(composeFindingAnswers({ reviewLink: null, answers: [big("c")] }));
  });

  test("keeps an answer that is over the limit alone in its own comment", () => {
    expect(
      packFindingAnswers({
        reviewLink: null,
        answers: [
          FIX_ANSWER,
          { ...QUESTION_ANSWER, body: "a".repeat(70_000) },
          FIX_ANSWER,
        ].map((answer, index) => ({ ...answer, id: `x${index}` })),
      }).map((comment) => comment.ids),
    ).toEqual([["x0"], ["x1"], ["x2"]]);
  });

  test("returns no comment for no answer", () => {
    expect(packFindingAnswers({ reviewLink: null, answers: [] })).toEqual([]);
  });
});

describe("replyLink", () => {
  test("points to the conversation comment", () => {
    expect(
      replyLink({
        repository: "o/r",
        prNumber: 3,
        kind: "issue_comment",
        databaseId: 77,
      }),
    ).toBe("https://github.com/o/r/pull/3#issuecomment-77");
  });

  test("points to the review", () => {
    expect(
      replyLink({
        repository: "o/r",
        prNumber: 3,
        kind: "review",
        databaseId: 77,
      }),
    ).toBe("https://github.com/o/r/pull/3#pullrequestreview-77");
  });

  test("has no link for a review comment, which is answered in its thread", () => {
    expect(
      replyLink({
        repository: "o/r",
        prNumber: 3,
        kind: "review_comment",
        databaseId: 77,
      }),
    ).toBeNull();
  });

  test.each([
    ["a malformed repository", "o/../r", 3, 77],
    ["a zero number", "o/r", 0, 77],
    ["a fractional number", "o/r", 1.5, 77],
    ["a zero database ID", "o/r", 3, 0],
    ["an unsafe database ID", "o/r", 3, 2 ** 60],
  ])("has no link for %s", (_name, repository, prNumber, databaseId) => {
    expect(
      replyLink({ repository, prNumber, kind: "issue_comment", databaseId }),
    ).toBeNull();
  });
});

describe("trustedCommentUrl", () => {
  test.each([
    ["a thread reply", "https://github.com/o/r/pull/3#discussion_r12"],
    ["a conversation comment", "https://github.com/o/r/pull/3#issuecomment-12"],
    [
      "another case of the name",
      "https://github.com/O/R/pull/3#issuecomment-12",
    ],
  ])("keeps the URL of %s", (_name, url) => {
    expect(trustedCommentUrl(url, "o/r")).toBe(url);
  });

  test.each([
    ["another host", "https://evil.example/o/r/pull/3#issuecomment-12"],
    ["a lookalike host", "https://github.com.evil.example/o/r/pull/3#a"],
    ["a plain http URL", "http://github.com/o/r/pull/3#issuecomment-12"],
    ["another repository", "https://github.com/o/x/pull/3#issuecomment-12"],
    ["no anchor", "https://github.com/o/r/pull/3"],
    ["an anchor with a space", "https://github.com/o/r/pull/3#a b"],
    ["an issue", "https://github.com/o/r/issues/3#issuecomment-12"],
    ["a longer path", "https://github.com/o/r/pull/3/files#diff-1"],
  ])("drops the URL of %s", (_name, url) => {
    expect(trustedCommentUrl(url, "o/r")).toBeNull();
  });

  test("drops every URL for a malformed repository", () => {
    expect(
      trustedCommentUrl("https://github.com/o/r/pull/3#a", "o/../r"),
    ).toBeNull();
  });
});

describe("isReplyPostDue", () => {
  const at = new Date("2026-12-09T00:00:00.000Z");
  const later = new Date(at.getTime() + POST_RETRY_DELAY_MS);
  const failed: ReplyPost = {
    state: "failed",
    reason: "rejected",
    attempts: 1,
    url: null,
    updatedAt: at,
  };

  test("handles a reply that has no record", () => {
    expect(isReplyPostDue(null, at)).toBe(true);
  });

  test("retries a rejected post after the delay", () => {
    expect(isReplyPostDue(failed, later)).toBe(true);
  });

  test("waits for the delay", () => {
    expect(isReplyPostDue(failed, new Date(later.getTime() - 1))).toBe(false);
  });

  test("stops at the limit of attempts", () => {
    expect(
      isReplyPostDue({ ...failed, attempts: MAX_POST_ATTEMPTS }, later),
    ).toBe(false);
  });

  test("retries a rate-limited post after the delay, whatever the attempts", () => {
    expect(
      isReplyPostDue(
        { ...failed, reason: "rate_limited", attempts: MAX_POST_ATTEMPTS },
        later,
      ),
    ).toBe(true);
  });

  test("waits for the delay after a rate limit too", () => {
    expect(
      isReplyPostDue(
        { ...failed, reason: "rate_limited" },
        new Date(later.getTime() - 1),
      ),
    ).toBe(false);
  });

  test("never retries a post whose outcome is unknown", () => {
    expect(
      isReplyPostDue({ ...failed, reason: "unknown_outcome" }, later),
    ).toBe(false);
  });

  test.each(["posting", "posted", "held", "skipped"] as const)(
    "never retries a %s post",
    (state) => {
      expect(isReplyPostDue({ ...failed, state, reason: null }, later)).toBe(
        false,
      );
    },
  );
});

describe("isReplyPostState and isReplyPostReason", () => {
  test("accept the known states", () => {
    expect(isReplyPostState("held")).toBe(true);
  });

  test("refuse the state of a frame that was removed", () => {
    expect(isReplyPostState("posted_frame_only")).toBe(false);
  });

  test("refuse an unknown state", () => {
    expect(isReplyPostState("done")).toBe(false);
  });

  test("accept the known reasons", () => {
    expect(isReplyPostReason("leak_scan_failed")).toBe(true);
  });

  test("accept the reason of a rate limit", () => {
    expect(isReplyPostReason("rate_limited")).toBe(true);
  });

  test.each(["url", "copied_text", "comment_workflow", "workflow_unreadable"])(
    "refuse the reason %s of a stop that was removed",
    (reason) => {
      expect(isReplyPostReason(reason)).toBe(false);
    },
  );

  test("refuse an unknown reason", () => {
    expect(isReplyPostReason("because")).toBe(false);
  });
});

describe("resolvesThread", () => {
  test("resolves the thread of a fix that pushed a commit", () => {
    expect(resolvesThread("fix", SHA)).toBe(true);
  });

  test("does not resolve the thread of a reply that was not written", () => {
    expect(resolvesThread("fix", SHA, true)).toBe(false);
  });

  test("does not resolve the thread of a fix without a pushed commit", () => {
    expect(resolvesThread("fix", null)).toBe(false);
  });

  test.each(["answer", "decline"] as const)(
    "does not resolve the thread of %s",
    (kind) => {
      expect(resolvesThread(kind, SHA)).toBe(false);
    },
  );
});

describe("canRetryResolve", () => {
  const at = new Date("2026-12-09T00:00:00.000Z");
  const later = new Date(at.getTime() + POST_RETRY_DELAY_MS);
  const failed: ThreadResolve = {
    state: "failed",
    reason: "rejected",
    attempts: 1,
    updatedAt: at,
  };

  test("retries a refused resolve after the delay", () => {
    expect(canRetryResolve(failed, later)).toBe(true);
  });

  test("waits for the delay", () => {
    expect(canRetryResolve(failed, new Date(later.getTime() - 1))).toBe(false);
  });

  test("stops at the limit of attempts", () => {
    expect(
      canRetryResolve({ ...failed, attempts: MAX_POST_ATTEMPTS }, later),
    ).toBe(false);
  });

  test("retries a rate-limited resolve whatever the attempts", () => {
    expect(
      canRetryResolve(
        { ...failed, reason: "rate_limited", attempts: MAX_POST_ATTEMPTS },
        later,
      ),
    ).toBe(true);
  });

  test("retries a resolve whose outcome is unknown, since resolving twice changes nothing", () => {
    expect(
      canRetryResolve({ ...failed, reason: "unknown_outcome" }, later),
    ).toBe(true);
  });

  test.each(["resolved", "skipped"] as const)(
    "never retries a %s resolve",
    (state) => {
      expect(canRetryResolve({ ...failed, state, reason: null }, later)).toBe(
        false,
      );
    },
  );
});

describe("countThreadResolves", () => {
  const at = new Date("2026-12-09T00:00:00.000Z");
  function resolve(overrides: Partial<ThreadResolve> = {}): ThreadResolve {
    return {
      state: "resolved",
      reason: null,
      attempts: 0,
      updatedAt: at,
      ...overrides,
    };
  }

  test("counts nothing for no record", () => {
    expect(countThreadResolves([], true)).toEqual([]);
  });

  test("counts the records of the same state and reason together", () => {
    expect(
      countThreadResolves([resolve(), resolve(), resolve()], true),
    ).toEqual([{ state: "resolved", reason: null, retry: true, count: 3 }]);
  });

  test("keeps the reasons apart", () => {
    expect(
      countThreadResolves(
        [resolve({ reason: "thread_gone" }), resolve()],
        true,
      ),
    ).toEqual([
      { state: "resolved", reason: null, retry: true, count: 1 },
      { state: "resolved", reason: "thread_gone", retry: true, count: 1 },
    ]);
  });

  test("keeps the reasons apart, whichever record comes first", () => {
    expect(
      countThreadResolves(
        [resolve(), resolve({ reason: "thread_gone" })],
        true,
      ).map((count) => count.reason),
    ).toEqual([null, "thread_gone"]);
  });

  test("keeps the records that are tried again apart from the ones that are not", () => {
    expect(
      countThreadResolves(
        [
          resolve({ state: "failed", reason: "rejected", attempts: 1 }),
          resolve({
            state: "failed",
            reason: "rejected",
            attempts: MAX_POST_ATTEMPTS,
          }),
        ],
        true,
      ),
    ).toEqual([
      { state: "failed", reason: "rejected", retry: true, count: 1 },
      { state: "failed", reason: "rejected", retry: false, count: 1 },
    ]);
  });

  test("does not try again after the period of posting has passed", () => {
    expect(
      countThreadResolves(
        [
          resolve({ state: "failed", reason: "rate_limited", attempts: 0 }),
          resolve({ state: "failed", reason: "unread_reply", attempts: 0 }),
        ],
        false,
      ).map((count) => count.retry),
    ).toEqual([false, false]);
  });

  test("tries a rate limit and an unread reply again while the period has not passed", () => {
    expect(
      countThreadResolves(
        [resolve({ state: "failed", reason: "unread_reply", attempts: 0 })],
        true,
      ).map((count) => count.retry),
    ).toEqual([true]);
  });

  test("lists the resolved first, then the skipped, then the failed", () => {
    expect(
      countThreadResolves(
        [
          resolve({ state: "failed", reason: "rejected" }),
          resolve({ state: "skipped", reason: "pull_request_unreadable" }),
          resolve(),
        ],
        true,
      ).map((count) => count.state),
    ).toEqual(["resolved", "skipped", "failed"]);
  });
});

describe("isThreadResolveState and isThreadResolveReason", () => {
  test.each(["resolved", "failed", "skipped"])(
    "accepts the state %s",
    (state) => {
      expect(isThreadResolveState(state)).toBe(true);
    },
  );

  test("refuses an unknown state", () => {
    expect(isThreadResolveState("posting")).toBe(false);
  });

  test.each([
    "already_resolved",
    "thread_gone",
    "rejected",
    "rate_limited",
    "unknown_outcome",
    "pull_request_closed",
    "pull_request_merged",
    "head_changed",
    "pull_request_unreadable",
    "thread_has_replies",
    "unread_reply",
  ])("accepts the reason %s", (reason) => {
    expect(isThreadResolveReason(reason)).toBe(true);
  });

  test("refuses an unknown reason", () => {
    expect(isThreadResolveReason("because")).toBe(false);
  });
});
