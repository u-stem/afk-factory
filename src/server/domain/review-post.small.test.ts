import { describe, expect, test } from "bun:test";

import { AUTO_REPLY_MARKER } from "@/server/domain/github-comment";
import {
  canTryReviewPost,
  composeFindingComment,
  composeReviewBody,
  hasReviewMarker,
  isReviewPostReason,
  isReviewPostState,
  judgePostMode,
  MAX_REVIEW_INLINE_COMMENTS,
  MAX_REVIEW_POST_ATTEMPTS,
  mentionLine,
  patchLines,
  placeFindings,
  REVIEW_BODY_MAX_LENGTH,
  REVIEW_POST_RETRY_DELAY_MS,
  type ReviewBodyInput,
  reviewMarker,
  type ReviewPost,
  statusDescription,
  strictestDraft,
  trustedReviewUrl,
} from "@/server/domain/review-post";

const NOW = new Date("2026-12-11T09:00:00.000Z");
const SHA = "a1b2c3d4e5f6".padEnd(40, "0");

describe("isReviewPostState", () => {
  test.each([
    "waiting_pending_review",
    "posting",
    "posted",
    "posted_draft",
    "held",
    "skipped",
    "failed",
    "unknown",
  ])("accepts %s", (state) => {
    expect(isReviewPostState(state)).toBe(true);
  });

  test("refuses a word that is not a state", () => {
    expect(isReviewPostState("done")).toBe(false);
  });
});

describe("isReviewPostReason", () => {
  test.each([
    "url",
    "reads_outside",
    "reads_unconfirmed",
    "comment_workflow",
    "body_only",
    "commit_rejected",
    "before_enabled",
    "window_expired",
    "label_not_yours",
    "rate_limited",
    "unknown_outcome",
  ])("accepts %s", (reason) => {
    expect(isReviewPostReason(reason)).toBe(true);
  });

  test("refuses a word that is not a reason", () => {
    expect(isReviewPostReason("because")).toBe(false);
  });
});

function post(overrides: Partial<ReviewPost>): ReviewPost {
  return {
    state: "failed",
    reason: "rejected",
    attempts: 1,
    url: null,
    draft: false,
    status: null,
    updatedAt: new Date(NOW.getTime() - REVIEW_POST_RETRY_DELAY_MS),
    ...overrides,
  };
}

describe("canTryReviewPost", () => {
  test("tries a review that has no record", () => {
    expect(canTryReviewPost(null, NOW)).toBe(true);
  });

  test.each(["waiting_pending_review", "unknown"] as const)(
    "tries a review in the state %s at every round",
    (state) => {
      expect(
        canTryReviewPost(post({ state, updatedAt: NOW, reason: null }), NOW),
      ).toBe(true);
    },
  );

  test("tries a refusal again after the delay", () => {
    expect(canTryReviewPost(post({}), NOW)).toBe(true);
  });

  test("does not try a refusal before the delay", () => {
    expect(canTryReviewPost(post({ updatedAt: NOW }), NOW)).toBe(false);
  });

  test("does not try a refusal again after the last attempt", () => {
    expect(
      canTryReviewPost(post({ attempts: MAX_REVIEW_POST_ATTEMPTS }), NOW),
    ).toBe(false);
  });

  test("tries a rate limit again without counting the attempts", () => {
    expect(
      canTryReviewPost(
        post({ reason: "rate_limited", attempts: MAX_REVIEW_POST_ATTEMPTS }),
        NOW,
      ),
    ).toBe(true);
  });

  test.each(["posting", "posted", "posted_draft", "held", "skipped"] as const)(
    "does not try a review in the state %s",
    (state) => {
      expect(canTryReviewPost(post({ state, reason: null }), NOW)).toBe(false);
    },
  );
});

describe("the marker", () => {
  test("holds the id of the post in a hidden comment", () => {
    expect(reviewMarker("post-1")).toBe("<!-- afk-factory-review:post-1 -->");
  });

  test("is found in a body that carries it", () => {
    expect(hasReviewMarker(`text\n${reviewMarker("post-1")}`, "post-1")).toBe(
      true,
    );
  });

  test("is not found for another post", () => {
    expect(hasReviewMarker(reviewMarker("post-2"), "post-1")).toBe(false);
  });
});

describe("mentionLine", () => {
  const other = { login: "octocat", isViewer: false };
  const own = { login: "me", isViewer: true };

  test.each([
    ["self", other, "@me"],
    ["author", other, "@octocat"],
    ["both", other, "@me @octocat"],
    ["none", other, null],
    ["self", own, "@me"],
    ["author", own, "@me"],
    ["both", own, "@me"],
    ["none", own, null],
  ] as const)(
    "turns the choice %s into the line for %j",
    (mention, author, expected) => {
      expect(mentionLine(mention, "me", author)).toBe(expected);
    },
  );

  test("does not call an author who is not a user", () => {
    expect(mentionLine("both", "me", { login: null, isViewer: false })).toBe(
      "@me",
    );
  });

  test("calls no one when only the author is wanted and the author is not a user", () => {
    expect(
      mentionLine("author", "me", { login: null, isViewer: false }),
    ).toBeNull();
  });

  test.each(["a b", "x\n@y", "-a", "a".repeat(40), "", "a@b"])(
    "does not call a login of the shape %j",
    (login) => {
      expect(mentionLine("both", "me", { login, isViewer: false })).toBe("@me");
    },
  );

  test("does not call the user when the login of the user has a wrong shape", () => {
    expect(mentionLine("self", "bad login", other)).toBeNull();
  });

  test("calls a person once when both logins differ only by case", () => {
    expect(mentionLine("both", "Me", { login: "me", isViewer: false })).toBe(
      "@Me",
    );
  });
});

describe("judgePostMode", () => {
  test.each([
    [true, false, "all", "draft"],
    [true, true, "all", "draft"],
    [false, false, "all", "draft"],
    [false, true, "all", "draft"],
    [true, false, "others", "immediate"],
    [true, true, "others", "draft"],
    [false, false, "others", "draft"],
    [false, true, "others", "draft"],
    [true, false, "none", "immediate"],
    [true, true, "none", "immediate"],
    [false, false, "none", "immediate"],
    [false, true, "none", "immediate"],
  ] as const)(
    "own %s, cross-repository %s, draft setting %s writes %s",
    (authorIsViewer, isCrossRepository, draft, expected) => {
      expect(judgePostMode({ authorIsViewer, isCrossRepository, draft })).toBe(
        expected,
      );
    },
  );
});

describe("strictestDraft", () => {
  test.each([
    ["all", "others", "all"],
    ["others", "all", "all"],
    ["others", "none", "others"],
    ["none", "others", "others"],
    ["none", "none", "none"],
    ["all", "none", "all"],
  ] as const)("takes the stricter of %s and %s: %s", (a, b, expected) => {
    expect(strictestDraft(a, b)).toBe(expected);
  });
});

describe("patchLines", () => {
  const PATCH = [
    "@@ -1,3 +1,4 @@ function a() {",
    " one",
    "-two",
    "+two b",
    "+two c",
    " three",
    "\\ No newline at end of file",
    "@@ -20,2 +30,3 @@",
    " ",
    "+added",
    "",
    " tail",
  ].join("\n");

  test("collects the added lines and the lines around them on the new side", () => {
    expect([...patchLines(PATCH)]).toEqual([1, 2, 3, 4, 30, 31, 32, 33]);
  });

  test("does not count the empty line after the last newline", () => {
    expect([...patchLines("@@ -1 +1 @@\n+a\n")]).toEqual([1]);
  });

  test("does not count a line before the first hunk", () => {
    expect([...patchLines("+a\n@@ -1 +5 @@\n+b")]).toEqual([5]);
  });

  test("returns nothing for an empty patch", () => {
    expect(patchLines("").size).toBe(0);
  });
});

describe("placeFindings", () => {
  const diff = new Map([
    ["src/a.ts", new Set([10, 11, 12])],
    ["src/binary.png", new Set<number>()],
  ]);

  test("places a finding on a line of the diff inline", () => {
    expect(placeFindings([{ path: "src/a.ts", line: 11 }], diff)).toEqual({
      inline: [{ index: 0, path: "src/a.ts", line: 11 }],
      text: [],
    });
  });

  test.each([
    ["a line outside of the hunks", { path: "src/a.ts", line: 99 }],
    ["a finding for a whole file", { path: "src/a.ts", line: null }],
    ["a file that is not in the diff", { path: "src/b.ts", line: 10 }],
    ["a file without a patch", { path: "src/binary.png", line: 1 }],
  ])("writes %s in the body", (_case, finding) => {
    expect(placeFindings([finding], diff)).toEqual({ inline: [], text: [0] });
  });

  test("keeps the order of the findings in both lists", () => {
    const placement = placeFindings(
      [
        { path: "src/a.ts", line: 10 },
        { path: "src/x.ts", line: 1 },
        { path: "src/a.ts", line: 12 },
      ],
      diff,
    );

    expect(placement).toEqual({
      inline: [
        { index: 0, path: "src/a.ts", line: 10 },
        { index: 2, path: "src/a.ts", line: 12 },
      ],
      text: [1],
    });
  });

  test("writes the findings over the cap in the body", () => {
    const lines = new Set(
      Array.from({ length: MAX_REVIEW_INLINE_COMMENTS + 1 }, (_, i) => i + 1),
    );
    const findings = Array.from(
      { length: MAX_REVIEW_INLINE_COMMENTS + 1 },
      (_, i) => ({ path: "f.ts", line: i + 1 }),
    );

    const placement = placeFindings(findings, new Map([["f.ts", lines]]));

    expect(placement.text).toEqual([MAX_REVIEW_INLINE_COMMENTS]);
  });
});

describe("composeFindingComment", () => {
  test("starts with the marker of automatic replies and ends with the marker of the post", () => {
    const comment = composeFindingComment({
      severity: "major",
      text: "> The read is stale.",
      postId: "post-1",
    });

    expect(comment).toBe(
      [
        AUTO_REPLY_MARKER,
        "**重要**",
        "",
        "> The read is stale.",
        "",
        "<!-- afk-factory-review:post-1 -->",
      ].join("\n"),
    );
  });
});

function bodyInput(overrides: Partial<ReviewBodyInput> = {}): ReviewBodyInput {
  return {
    mention: "@me",
    headSha: SHA,
    executed: false,
    stopReason: null,
    moved: false,
    summary: "> The change is small.",
    unverified: null,
    clean: false,
    findings: [],
    inlineCount: 0,
    postId: "post-1",
    ...overrides,
  };
}

describe("composeReviewBody", () => {
  test("starts with the marker of automatic replies and ends with the marker of the post", () => {
    const body = composeReviewBody(bodyInput());

    expect(body).toBe(
      [
        `${AUTO_REPLY_MARKER}\n@me\nafk-factory が書いたレビューです。\nレビューしたコミット: \`${SHA}\`\nコードは動かさず、読んだだけです。`,
        "> The change is small.",
        "<!-- afk-factory-review:post-1 -->",
      ].join("\n\n"),
    );
  });

  test("leaves out the line of the mention when no one is called", () => {
    expect(composeReviewBody(bodyInput({ mention: null }))).not.toContain(
      "@me",
    );
  });

  test("says that the code was run", () => {
    expect(composeReviewBody(bodyInput({ executed: true }))).toContain(
      "コードを動かして確かめました。",
    );
  });

  test("says that the pull request moved", () => {
    expect(composeReviewBody(bodyInput({ moved: true }))).toContain(
      "レビューした後に、PR の先頭が動きました。",
    );
  });

  test("says that there is no finding for a clean review", () => {
    expect(composeReviewBody(bodyInput({ clean: true }))).toContain(
      "指摘はありません。",
    );
  });

  test("does not say that there is no finding for a review that is not clean", () => {
    expect(composeReviewBody(bodyInput())).not.toContain("指摘はありません。");
  });

  test("writes the reason of not running the code before the summary", () => {
    const body = composeReviewBody(bodyInput({ stopReason: "> Not safe." }));

    expect(body).toContain("コードを動かさなかった理由:\n> Not safe.");
  });

  test("tells the number of the findings that are inline", () => {
    expect(composeReviewBody(bodyInput({ inlineCount: 3 }))).toContain(
      "行への指摘が 3 件あります。",
    );
  });

  test("writes the findings that have no place, with their weight", () => {
    const body = composeReviewBody(
      bodyInput({
        findings: [
          { severity: "critical", text: "> src/a.ts:1 Bug" },
          { severity: "minor", text: "> src/b.ts Naming" },
        ],
      }),
    );

    expect(body).toContain("**重大**\n> src/a.ts:1 Bug");
    expect(body).toContain("**軽微**\n> src/b.ts Naming");
  });

  test("writes what was not checked", () => {
    expect(
      composeReviewBody(bodyInput({ unverified: "> The tests were not run" })),
    ).toContain("確かめていないこと:\n> The tests were not run");
  });

  test("writes only the frame and the note when the summary is left out", () => {
    const body = composeReviewBody(
      bodyInput({
        summary: null,
        findings: [{ severity: "minor", text: "x" }],
      }),
    );

    expect(body).toContain("内容は、ファクトリーの画面で読めます。");
    expect(body).not.toContain("**軽微**");
  });

  test("drops the last findings and counts them when the body would be too long", () => {
    const long = "x".repeat(REVIEW_BODY_MAX_LENGTH);
    const body = composeReviewBody(
      bodyInput({
        findings: [
          { severity: "major", text: `first ${long}` },
          { severity: "major", text: `second ${long}` },
        ],
      }),
    );

    expect(body).toContain("長いため、2 件の指摘を省きました。");
  });

  test("keeps the findings that fit and drops only the rest", () => {
    const long = "x".repeat(REVIEW_BODY_MAX_LENGTH - 100);
    const body = composeReviewBody(
      bodyInput({
        findings: [
          { severity: "major", text: "short one" },
          { severity: "major", text: `long ${long}` },
        ],
      }),
    );

    expect(body).toContain("short one");
    expect(body).toContain("長いため、1 件の指摘を省きました。");
  });
});

describe("statusDescription", () => {
  test("names the short commit", () => {
    expect(statusDescription(SHA)).toBe("指摘はありません (a1b2c3d)");
  });
});

describe("trustedReviewUrl", () => {
  test("keeps the url of a review of the same pull request", () => {
    const url = "https://github.com/acme/blog/pull/31#pullrequestreview-77";

    expect(trustedReviewUrl(url, "acme/blog")).toBe(url);
  });

  test.each([
    "https://github.com/acme/other/pull/31#pullrequestreview-77",
    "https://evil.example/acme/blog/pull/31#pullrequestreview-77",
    "https://github.com/acme/blog/pull/31",
    "https://github.com/acme/blog/pull/31#pullrequestreview-x",
    "https://github.com/acme/blog/pull/x#pullrequestreview-1",
  ])("drops the url %s", (url) => {
    expect(trustedReviewUrl(url, "acme/blog")).toBeNull();
  });

  test("drops every url when the repository has a wrong shape", () => {
    expect(
      trustedReviewUrl(
        "https://github.com/acme/blog/pull/31#pullrequestreview-77",
        "acme",
      ),
    ).toBeNull();
  });
});
