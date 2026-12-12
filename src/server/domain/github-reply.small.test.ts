import { describe, expect, test } from "bun:test";

import {
  canRetryPost,
  composeReply,
  FAILURE_NOTICE,
  isReplyPostReason,
  isReplyPostState,
  MAX_POST_ATTEMPTS,
  POST_RETRY_DELAY_MS,
  replyLink,
  type ReplyPost,
  trustedCommentUrl,
} from "@/server/domain/github-reply";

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
    ).toBe("[自動返信]\n`0123456` で対応しました。\n\n色を変えました。");
  });

  test("writes the answer line for an answer", () => {
    expect(
      composeReply({
        kind: "answer",
        commitSha: null,
        replyLink: null,
        body: "理由は次のとおりです。",
      }),
    ).toBe("[自動返信]\n質問に回答します。\n\n理由は次のとおりです。");
  });

  test("writes the decline line for a decline", () => {
    expect(
      composeReply({
        kind: "decline",
        commitSha: null,
        replyLink: null,
        body: "方針に合わないためです。",
      }),
    ).toBe("[自動返信]\n対応を見送りました。\n\n方針に合わないためです。");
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
      "[自動返信]\n質問に回答します。\n返信先: https://github.com/o/r/pull/3#issuecomment-9\n\nはい。",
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
      "[自動返信]\n質問に回答します。\n\n- a\n- b\n\n```ts\nconst a = 1;\n```",
    );
  });

  test("ends the frame at its last line when the body is empty", () => {
    expect(
      composeReply({
        kind: "answer",
        commitSha: null,
        replyLink: null,
        body: "",
      }),
    ).toBe("[自動返信]\n質問に回答します。");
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

  test("starts the failure notice with the marker", () => {
    expect(FAILURE_NOTICE).toBe(
      "[自動返信]\n対応できませんでした。PR は変わっていません。",
    );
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

describe("canRetryPost", () => {
  const at = new Date("2026-12-09T00:00:00.000Z");
  const later = new Date(at.getTime() + POST_RETRY_DELAY_MS);
  const failed: ReplyPost = {
    state: "failed",
    reason: "rejected",
    attempts: 1,
    url: null,
    updatedAt: at,
  };

  test("retries a rejected post after the delay", () => {
    expect(canRetryPost(failed, later)).toBe(true);
  });

  test("waits for the delay", () => {
    expect(canRetryPost(failed, new Date(later.getTime() - 1))).toBe(false);
  });

  test("stops at the limit of attempts", () => {
    expect(
      canRetryPost({ ...failed, attempts: MAX_POST_ATTEMPTS }, later),
    ).toBe(false);
  });

  test("retries a rate-limited post after the delay, whatever the attempts", () => {
    expect(
      canRetryPost(
        { ...failed, reason: "rate_limited", attempts: MAX_POST_ATTEMPTS },
        later,
      ),
    ).toBe(true);
  });

  test("waits for the delay after a rate limit too", () => {
    expect(
      canRetryPost(
        { ...failed, reason: "rate_limited" },
        new Date(later.getTime() - 1),
      ),
    ).toBe(false);
  });

  test("never retries a post whose outcome is unknown", () => {
    expect(canRetryPost({ ...failed, reason: "unknown_outcome" }, later)).toBe(
      false,
    );
  });

  test.each(["posting", "posted", "held", "skipped"] as const)(
    "never retries a %s post",
    (state) => {
      expect(canRetryPost({ ...failed, state, reason: null }, later)).toBe(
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
