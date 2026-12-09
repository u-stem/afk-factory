import { describe, expect, test } from "bun:test";

import {
  canRetryPost,
  composeReply,
  COPIED_TEXT_MIN_LENGTH,
  copiesText,
  copyFragments,
  FAILURE_NOTICE,
  FRAME_ONLY_NOTE,
  isReplyPostReason,
  isReplyPostState,
  MAX_POST_ATTEMPTS,
  POST_RETRY_DELAY_MS,
  replyLink,
  type ReplyPost,
  revealsLocalName,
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

  test("leaves out the body and points to the screen in a frame only", () => {
    expect(
      composeReply({
        kind: "decline",
        commitSha: null,
        replyLink: null,
        body: null,
      }),
    ).toBe(`[自動返信]\n対応を見送りました。\n\n${FRAME_ONLY_NOTE}`);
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

describe("revealsLocalName", () => {
  const names = {
    paths: ["/Users/alice", "/Users/alice/Library/afk/"],
    userName: "alice",
  };

  test("finds the home folder", () => {
    expect(revealsLocalName("see /Users/alice/work/a.ts", names)).toBe(true);
  });

  test("finds the home folder in another case", () => {
    expect(revealsLocalName("see /users/ALICE/work", names)).toBe(true);
  });

  test("finds the data folder written with a trailing slash", () => {
    expect(revealsLocalName("at /Users/alice/Library/afk", names)).toBe(true);
  });

  test("finds the user name as a segment of another path", () => {
    expect(revealsLocalName("in /home/alice/code", names)).toBe(true);
  });

  test("finds the user name as a segment of a Windows path", () => {
    expect(revealsLocalName("in C:\\Users\\alice\\code", names)).toBe(true);
  });

  test("finds the user name as the last segment", () => {
    expect(revealsLocalName("in /home/alice", names)).toBe(true);
  });

  test("does not find the user name inside a longer word", () => {
    expect(
      revealsLocalName("the alice-chan and malice in /x/alicex/y", names),
    ).toBe(false);
  });

  test("does not find ordinary text", () => {
    expect(revealsLocalName("src/server/a.ts を直しました", names)).toBe(false);
  });

  test("treats a user name with regular expression characters literally", () => {
    expect(revealsLocalName("/home/ab/c", { paths: [], userName: "a.+" })).toBe(
      false,
    );
  });

  test("ignores an empty path and an empty user name", () => {
    expect(revealsLocalName("/a/b", { paths: [""], userName: "" })).toBe(false);
  });
});

describe("copiesText", () => {
  const source =
    "ログイン画面のボタンの色を青にして、さらに文字を大きくしてください";

  // 元の文から、連なりの組を作り、文と比べる。
  function copies(text: string, sources: readonly string[]): boolean {
    return copiesText(text, copyFragments(sources));
  }

  test("finds a long stretch that the text shares with a source", () => {
    expect(
      copies("対応: ログイン画面のボタンの色を青にして、さらに文字を大きく", [
        source,
      ]),
    ).toBe(true);
  });

  test("finds the stretch when the spaces differ", () => {
    expect(
      copies("a  b\n c  d  e  f  g  h  i  j  k  l  m", [
        "x a b c d e f g h i j k l m y",
      ]),
    ).toBe(true);
  });

  test("does not find a stretch just under the limit", () => {
    const shared = "あ".repeat(COPIED_TEXT_MIN_LENGTH - 1);
    expect(copies(`い${shared}う`, [`え${shared}お`])).toBe(false);
  });

  test("finds a stretch of exactly the limit", () => {
    const shared = "あ".repeat(COPIED_TEXT_MIN_LENGTH);
    expect(copies(`い${shared}う`, [`え${shared}お`])).toBe(true);
  });

  test("does not find anything without sources", () => {
    expect(copies(source, [])).toBe(false);
  });

  test("does not find anything when the source is shorter than the limit", () => {
    expect(copies(source, ["短い文"])).toBe(false);
  });

  test("checks every source", () => {
    expect(copies(source, ["関係のない文です", source])).toBe(true);
  });

  test("answers for many texts from the one set that was built once", () => {
    const fragments = copyFragments([source]);

    expect([
      copiesText(source, fragments),
      copiesText(
        "まったく別の、長い文章を書いています。これは重ならない",
        fragments,
      ),
      copiesText(`前${source}後`, fragments),
    ]).toEqual([true, false, true]);
  });
});

describe("copyFragments", () => {
  test("makes one fragment for each place where a stretch starts", () => {
    const distinct = Array.from(
      { length: COPIED_TEXT_MIN_LENGTH + 6 },
      (_, i) => String.fromCodePoint(0x3042 + i),
    ).join("");

    expect(copyFragments([distinct]).size).toBe(7);
  });

  test("makes no fragment from a source shorter than the limit", () => {
    expect(copyFragments(["短い"]).size).toBe(0);
  });

  test("joins the fragments of all the sources", () => {
    const first = "あ".repeat(COPIED_TEXT_MIN_LENGTH);
    const second = "い".repeat(COPIED_TEXT_MIN_LENGTH);

    expect(copyFragments([first, second]).size).toBe(2);
  });

  test("makes the same fragments when the spaces differ", () => {
    expect([...copyFragments(["a  b\n c"])]).toEqual([
      ...copyFragments(["a b c"]),
    ]);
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

  test.each([
    "posting",
    "posted",
    "posted_frame_only",
    "held",
    "skipped",
  ] as const)("never retries a %s post", (state) => {
    expect(canRetryPost({ ...failed, state, reason: null }, later)).toBe(false);
  });
});

describe("isReplyPostState and isReplyPostReason", () => {
  test("accept the known states", () => {
    expect(isReplyPostState("posted_frame_only")).toBe(true);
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

  test("refuse an unknown reason", () => {
    expect(isReplyPostReason("because")).toBe(false);
  });
});
