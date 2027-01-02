import { describe, expect, test } from "bun:test";

import { FACTORY_POST_MARKER } from "@/server/domain/github-comment";
import {
  MAX_POST_ATTEMPTS,
  POST_RETRY_DELAY_MS,
} from "@/server/domain/post-attempt";
import type { ReadOnlyReason } from "@/server/domain/pull-request-review";
import {
  composeFindingComment,
  composeReviewBody,
  findingMarker,
  hasReviewMarker,
  isFactoryReviewBody,
  isFinalReviewPost,
  isReviewPostDue,
  isReviewPostReason,
  isReviewPostSettled,
  isReviewPostState,
  judgePostMode,
  judgeRequestedPost,
  matchInlineComments,
  MAX_REVIEW_INLINE_COMMENTS,
  parseFindingMarker,
  patchLines,
  pendingStatusDescription,
  placeFindings,
  REVIEW_BODY_MAX_LENGTH,
  REVIEW_DRAFT_WATCH_MS,
  REVIEW_POST_DUE_STATES,
  REVIEW_POST_STATES,
  type ReviewBodyInput,
  reviewFooter,
  reviewMarker,
  type ReviewPost,
  reviewPostRequestStanding,
  reviewPostWindowStart,
  statusDescription,
  strictestDraft,
  trustedReviewUrl,
  UNREAD_FILES_SHOWN,
} from "@/server/domain/review-post";
import {
  renderLikeGithub,
  textOutsideCode,
  visibleMentions,
} from "@/server/infrastructure/markdown/post-markdown.test-support";
import { preparePostText } from "@/server/infrastructure/markdown/post-text-preparer";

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
    "discarded",
  ])("accepts %s", (state) => {
    expect(isReviewPostState(state)).toBe(true);
  });

  test("refuses a word that is not a state", () => {
    expect(isReviewPostState("done")).toBe(false);
  });
});

describe("isReviewPostReason", () => {
  test.each([
    "local_path",
    "mention_found",
    "reads_outside",
    "reads_unconfirmed",
    "body_only",
    "commit_rejected",
    "before_enabled",
    "window_expired",
    "label_not_yours",
    "rate_limited",
    "unknown_outcome",
    "unknown_expired",
    "factory_draft",
    "repository_renamed",
    "waiting_expired",
    "head_moved",
  ])("accepts %s", (reason) => {
    expect(isReviewPostReason(reason)).toBe(true);
  });

  test.each(["url", "comment_workflow", "workflow_unreadable"])(
    "refuses %s, the reason of a stop that was removed",
    (reason) => {
      expect(isReviewPostReason(reason)).toBe(false);
    },
  );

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
    headMoved: null,
    status: null,
    updatedAt: new Date(NOW.getTime() - POST_RETRY_DELAY_MS),
    ...overrides,
  };
}

describe("isReviewPostDue", () => {
  test("tries a review that has no record", () => {
    expect(isReviewPostDue(null, NOW)).toBe(true);
  });

  test.each(["waiting_pending_review", "unknown"] as const)(
    "tries a review in the state %s at every round",
    (state) => {
      expect(
        isReviewPostDue(post({ state, updatedAt: NOW, reason: null }), NOW),
      ).toBe(true);
    },
  );

  test("tries a refusal again after the delay", () => {
    expect(isReviewPostDue(post({}), NOW)).toBe(true);
  });

  test("does not try a refusal before the delay", () => {
    expect(isReviewPostDue(post({ updatedAt: NOW }), NOW)).toBe(false);
  });

  test("does not try a refusal again after the last attempt", () => {
    expect(isReviewPostDue(post({ attempts: MAX_POST_ATTEMPTS }), NOW)).toBe(
      false,
    );
  });

  test("tries a rate limit again without counting the attempts", () => {
    expect(
      isReviewPostDue(
        post({ reason: "rate_limited", attempts: MAX_POST_ATTEMPTS }),
        NOW,
      ),
    ).toBe(true);
  });

  test("does not try an unknown outcome that was given up", () => {
    expect(
      isReviewPostDue(
        post({ state: "unknown", reason: "unknown_expired", updatedAt: NOW }),
        NOW,
      ),
    ).toBe(false);
  });

  test.each([
    "posting",
    "posted",
    "posted_draft",
    "held",
    "skipped",
    "discarded",
  ] as const)("does not try a review in the state %s", (state) => {
    expect(isReviewPostDue(post({ state, reason: null }), NOW)).toBe(false);
  });
});

describe("REVIEW_POST_DUE_STATES", () => {
  test.each(REVIEW_POST_STATES)(
    "lists the state %s only if a record in it can be due",
    (state) => {
      const dueSomeDay = [
        post({ state, reason: null }),
        post({ state, reason: "rejected" }),
        post({ state, reason: "rate_limited" }),
        post({ state, reason: "unknown_outcome" }),
      ].some((record) => isReviewPostDue(record, NOW));
      expect(REVIEW_POST_DUE_STATES.some((listed) => listed === state)).toBe(
        dueSomeDay,
      );
    },
  );
});

describe("isReviewPostSettled", () => {
  test.each([
    "posted",
    "posted_draft",
    "held",
    "skipped",
    "discarded",
  ] as const)("settles a review in the state %s", (state) => {
    expect(isReviewPostSettled(post({ state, reason: null }))).toBe(true);
  });

  test.each(["waiting_pending_review", "posting"] as const)(
    "does not settle a review in the state %s",
    (state) => {
      expect(isReviewPostSettled(post({ state, reason: null }))).toBe(false);
    },
  );

  test("settles a review that will not be tried again", () => {
    expect(isReviewPostSettled(post({ attempts: MAX_POST_ATTEMPTS }))).toBe(
      true,
    );
  });

  test("does not settle a refusal that will be tried again", () => {
    expect(isReviewPostSettled(post({ attempts: 1 }))).toBe(false);
  });

  test("does not settle a state that is not known", () => {
    expect(
      isReviewPostSettled({ state: "garbage", reason: null, attempts: 0 }),
    ).toBe(false);
  });
});

describe("reviewPostRequestStanding", () => {
  function standing(
    postRecord: ReviewPost | null,
    requested: boolean,
    postingOn: boolean,
  ) {
    return reviewPostRequestStanding({
      post: postRecord,
      requested,
      postingOn,
    });
  }

  test("lets a human ask for a review that has no record while the posting is off", () => {
    expect(standing(null, false, false)).toBe("requestable");
  });

  test("leaves a review that has no record to the round while the posting is on", () => {
    expect(standing(null, false, true)).toBe("unavailable");
  });

  test.each([false, true])(
    "knows that a review that was asked for waits for the round (posting on: %s)",
    (postingOn) => {
      expect(standing(null, true, postingOn)).toBe("requested");
    },
  );

  test.each(["before_enabled", "window_expired", "waiting_expired"] as const)(
    "lets a human ask for a review that was skipped for %s",
    (reason) => {
      expect(standing(post({ state: "skipped", reason }), false, true)).toBe(
        "requestable",
      );
    },
  );

  test.each([
    "pull_request_closed",
    "pull_request_merged",
    "pull_request_unreadable",
    "label_missing",
    "label_not_yours",
    "repository_renamed",
    "repository_unregistered",
    "head_moved",
  ] as const)(
    "does not let a human ask for a review skipped for %s",
    (reason) => {
      expect(standing(post({ state: "skipped", reason }), false, false)).toBe(
        "unavailable",
      );
    },
  );

  test("does not let a human ask for a review that was skipped without a reason", () => {
    expect(
      standing(post({ state: "skipped", reason: null }), false, false),
    ).toBe("unavailable");
  });

  test.each([
    "waiting_pending_review",
    "posting",
    "posted",
    "posted_draft",
    "held",
    "failed",
    "unknown",
    "discarded",
  ] as const)(
    "does not let a human ask for a review in the state %s",
    (state) => {
      expect(standing(post({ state, reason: null }), false, false)).toBe(
        "unavailable",
      );
    },
  );

  test("does not call a review requested once it has a record", () => {
    expect(standing(post({ state: "posted", reason: null }), true, false)).toBe(
      "unavailable",
    );
  });
});

describe("judgeRequestedPost", () => {
  test("lets a pull request that is open and at the reviewed commit through", () => {
    expect(judgeRequestedPost({ state: "open", headSha: SHA }, SHA)).toBeNull();
  });

  test("refuses a pull request that moved", () => {
    expect(
      judgeRequestedPost({ state: "open", headSha: "f".repeat(40) }, SHA),
    ).toBe("head_moved");
  });

  test("refuses a pull request that was closed", () => {
    expect(judgeRequestedPost({ state: "closed", headSha: SHA }, SHA)).toBe(
      "pull_request_closed",
    );
  });

  test("refuses a pull request that was merged", () => {
    expect(judgeRequestedPost({ state: "merged", headSha: SHA }, SHA)).toBe(
      "pull_request_merged",
    );
  });
});

describe("reviewPostWindowStart", () => {
  const FINISHED = new Date("2026-12-01T00:00:00.000Z");

  test("is the end of the review when nobody asked", () => {
    expect(reviewPostWindowStart(FINISHED, null)).toBe(FINISHED);
  });

  test("is the time of the request when it came after the end", () => {
    expect(reviewPostWindowStart(FINISHED, NOW)).toBe(NOW);
  });

  test("is the end of the review when the request is not later", () => {
    expect(
      reviewPostWindowStart(FINISHED, new Date(FINISHED.getTime() - 1)),
    ).toBe(FINISHED);
  });
});

describe("the marker", () => {
  test("holds the id of the post in a hidden comment", () => {
    expect(reviewMarker("post-1")).toBe("<!-- afktory-review:post-1 -->");
  });

  test("is found in a body that carries it", () => {
    expect(hasReviewMarker(`text\n${reviewMarker("post-1")}`, "post-1")).toBe(
      true,
    );
  });

  test("is not found for another post", () => {
    expect(hasReviewMarker(reviewMarker("post-2"), "post-1")).toBe(false);
  });

  // GitHub には、前の名前の印を持つ投稿が残っている。
  test("of the former name is found", () => {
    expect(
      hasReviewMarker("text\n<!-- afk-factory-review:post-1 -->", "post-1"),
    ).toBe(true);
  });

  test("of the former name is not found for another post", () => {
    expect(
      hasReviewMarker("<!-- afk-factory-review:post-2 -->", "post-1"),
    ).toBe(false);
  });

  test("of the former name is still a marker of the factory", () => {
    expect(isFactoryReviewBody("<!-- afk-factory-review:post-1 -->")).toBe(
      true,
    );
  });

  test("of a line comment holds the index of the finding after the id of the post", () => {
    expect(findingMarker("post-1", 3)).toBe("<!-- afktory-review:post-1#3 -->");
  });

  test("of a line comment is not taken for the marker of the body", () => {
    expect(hasReviewMarker(findingMarker("post-1", 0), "post-1")).toBe(false);
  });

  test("of a line comment is still a marker of the factory", () => {
    expect(isFactoryReviewBody(findingMarker("post-1", 0))).toBe(true);
  });
});

describe("parseFindingMarker", () => {
  const comment = (marker: string) => `${FACTORY_POST_MARKER}\n${marker}\ntext`;

  test("reads back what findingMarker wrote", () => {
    expect(parseFindingMarker(comment(findingMarker("0194-abc", 12)))).toEqual({
      postId: "0194-abc",
      index: 12,
    });
  });

  test("reads the marker of the former name", () => {
    expect(
      parseFindingMarker(
        "<!-- afk-factory -->\n<!-- afk-factory-review:0194-abc#12 -->\ntext",
      ),
    ).toEqual({ postId: "0194-abc", index: 12 });
  });

  test("reads a comment that GitHub returns with CRLF line breaks", () => {
    expect(
      parseFindingMarker(
        `${FACTORY_POST_MARKER}\r\n${findingMarker("p", 1)}\r\ntext`,
      ),
    ).toEqual({ postId: "p", index: 1 });
  });

  test("reads nothing from the marker of the body, which has no index", () => {
    expect(parseFindingMarker(comment(reviewMarker("p")))).toBeNull();
  });

  test("reads nothing from a body without the marker of the factory on the first line", () => {
    expect(parseFindingMarker(`text\n${findingMarker("p", 1)}`)).toBeNull();
  });

  test("reads nothing from a marker that is not on the second line", () => {
    expect(
      parseFindingMarker(
        `${FACTORY_POST_MARKER}\ntext\n${findingMarker("p", 1)}`,
      ),
    ).toBeNull();
  });

  test.each([
    ["a negative index", "<!-- afktory-review:p#-1 -->"],
    ["a fraction", "<!-- afktory-review:p#1.5 -->"],
    ["a leading zero", "<!-- afktory-review:p#01 -->"],
    ["an empty id", "<!-- afktory-review:#1 -->"],
    ["trailing text", "<!-- afktory-review:p#1 --> x"],
    ["trailing spaces", "<!-- afktory-review:p#1 -->  "],
    ["a trailing tab", "<!-- afktory-review:p#1 -->\t"],
    [
      "the first integer beyond the safe range",
      `<!-- afktory-review:p#${Number.MAX_SAFE_INTEGER + 1} -->`,
    ],
  ] as const)("reads nothing from %s", (_case, marker) => {
    expect(parseFindingMarker(comment(marker))).toBeNull();
  });

  test("reads nothing from an index that is too large to be exact", () => {
    expect(
      parseFindingMarker(
        comment("<!-- afktory-review:p#99999999999999999999 -->"),
      ),
    ).toBeNull();
  });

  test("reads the largest safe integer", () => {
    expect(
      parseFindingMarker(comment(findingMarker("p", Number.MAX_SAFE_INTEGER)))
        ?.index,
    ).toBe(Number.MAX_SAFE_INTEGER);
  });

  test("reads nothing from an empty body", () => {
    expect(parseFindingMarker("")).toBeNull();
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

  test("writes a finding for the whole pull request in the body", () => {
    expect(placeFindings([{ path: null, line: null }], diff)).toEqual({
      inline: [],
      text: [0],
    });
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
  test("starts with the hidden marker of the factory and the marker of the post, before the text of the agent, and has no footer", () => {
    const comment = composeFindingComment({
      label: "imo",
      depth: null,
      title: "The read is stale",
      body: "Read it again.",
      checked: [],
      postId: "post-1",
      index: 2,
    });

    expect(comment).toBe(
      [
        FACTORY_POST_MARKER,
        "<!-- afktory-review:post-1#2 -->",
        "**[IMO]** The read is stale",
        "",
        "Read it again.",
      ].join("\n"),
    );
  });

  test("writes how far a must was checked under the headline", () => {
    expect(
      composeFindingComment({
        label: "must",
        depth: "guessed",
        title: "t",
        body: "b",
        checked: [],
        postId: "p",
        index: 0,
      }),
    ).toEndWith("**[MUST]** t\n確認の深さ: 推測\n\nb");
  });

  test("does not quote the body", () => {
    expect(
      composeFindingComment({
        label: "nits",
        depth: null,
        title: "t",
        body: "- a\n- b",
        checked: [],
        postId: "p",
        index: 0,
      }),
    ).not.toContain("> ");
  });

  test("folds what was checked after the body", () => {
    expect(
      composeFindingComment({
        label: "imo",
        depth: null,
        title: "t",
        body: "b",
        checked: ["C", "D"],
        postId: "p",
        index: 0,
      }),
    ).toBe(
      `${FACTORY_POST_MARKER}\n<!-- afktory-review:p#0 -->\n**[IMO]** t\n\nb\n\n<details>\n<summary>確認したこと</summary>\n\n- C\n- D\n\n</details>`,
    );
  });

  test("keeps a suggestion block as it is", () => {
    const body = "Use a constant.\n\n```suggestion\n  return LIMIT;\n```";

    expect(
      composeFindingComment({
        label: "nits",
        depth: null,
        title: "Magic number",
        body,
        checked: [],
        postId: "p",
        index: 0,
      }),
    ).toContain(`\n\n${body}`);
  });

  test("writes only the label when the title is empty", () => {
    expect(
      composeFindingComment({
        label: "must",
        depth: null,
        title: "",
        body: "b",
        checked: [],
        postId: "p",
        index: 0,
      }).split("\n")[2],
    ).toBe("**[MUST]**");
  });

  test.each([
    ["must", "**[MUST]** Title"],
    ["imo", "**[IMO]** Title"],
    ["nits", "**[NITS]** Title"],
    ["q", "**[Q]** Title"],
  ] as const)(
    "heads a %s finding with its bracketed label",
    (label, heading) => {
      expect(
        composeFindingComment({
          label,
          depth: null,
          title: "Title",
          body: "",
          checked: [],
          postId: "p",
          index: 0,
        }).split("\n")[2],
      ).toBe(heading);
    },
  );

  test("leaves out the body block when the body is empty", () => {
    expect(
      composeFindingComment({
        label: "nits",
        depth: null,
        title: "t",
        body: "",
        checked: [],
        postId: "p",
        index: 0,
      }),
    ).toBe(
      [FACTORY_POST_MARKER, "<!-- afktory-review:p#0 -->", "**[NITS]** t"].join(
        "\n",
      ),
    );
  });
});

function bodyInput(overrides: Partial<ReviewBodyInput> = {}): ReviewBodyInput {
  return {
    headSha: SHA,
    executed: true,
    ranPrCode: true,
    readOnly: false,
    readOnlyReason: null,
    stopReason: null,
    moved: false,
    ciFailed: false,
    summary: "The change is small.",
    previous: null,
    checked: [],
    unverified: [],
    unreadFiles: [],
    completion: "complete",
    labels: [],
    findings: [],
    inlineCount: 0,
    unhanded: null,
    postId: "post-1",
    ...overrides,
  };
}

// 本文の見出しの行。
function headlineOf(input: Partial<ReviewBodyInput>): string | undefined {
  return composeReviewBody(bodyInput(input))
    .split("\n")
    .find((line) => line.startsWith("## "));
}

describe("the headline of composeReviewBody", () => {
  test("asks to look at the files whose diff was not read", () => {
    expect(headlineOf({ unreadFiles: ["a.ts", "b.ts"] })).toBe(
      "## 👀 マージ前に見てほしい点が1つあります",
    );
  });

  test("still says there is no finding when files were not read", () => {
    expect(composeReviewBody(bodyInput({ unreadFiles: ["a.ts"] }))).toContain(
      "\n\n指摘はありません。\n\n",
    );
  });

  test.each<[string, NonNullable<ReviewBodyInput["previous"]>]>([
    ["remains", { total: 1, verdicts: ["not_fixed"] }],
    ["has no result", { total: 1, verdicts: [] }],
  ])(
    "asks to look at a previous finding that %s when there is no finding",
    (_case, previous) => {
      expect(headlineOf({ previous })).toBe(
        "## 👀 マージ前に見てほしい点が1つあります",
      );
    },
  );

  test("does not count a previous finding that remains when there are findings", () => {
    expect(
      headlineOf({
        previous: { total: 1, verdicts: ["not_fixed"] },
        labels: ["imo"],
      }),
    ).toBe("## ✅ マージを止める指摘はありません");
  });

  test("tells that there is no finding when the previous ones are settled", () => {
    expect(
      headlineOf({
        previous: { total: 2, verdicts: ["answered", "decline_accepted"] },
      }),
    ).toBe("## ✅ 指摘はありません");
  });

  test("counts the findings that must be fixed", () => {
    expect(headlineOf({ labels: ["must", "must", "imo"] })).toBe(
      "## 🛑 マージ前に直す点が2件あります",
    );
  });

  test("puts the findings that must be fixed before a failed CI", () => {
    expect(headlineOf({ labels: ["must"], ciFailed: true })).toBe(
      "## 🛑 マージ前に直す点が1件あります",
    );
  });

  test("tells a failed CI even when there is no finding", () => {
    expect(headlineOf({ ciFailed: true })).toBe("## ❌ CI が失敗しています");
  });

  test("puts a failed CI before a review that stopped", () => {
    expect(headlineOf({ ciFailed: true, completion: "stopped" })).toBe(
      "## ❌ CI が失敗しています",
    );
  });

  test("tells a review that stopped", () => {
    expect(headlineOf({ completion: "stopped", unverified: ["U"] })).toBe(
      "## ⚠️ レビューを最後まで終えていません",
    );
  });

  test("tells a report with a missing part", () => {
    expect(headlineOf({ completion: "partial" })).toBe(
      "## ⚠️ レビューの報告が一部欠けています",
    );
  });

  test("counts the questions and what was not checked together", () => {
    expect(headlineOf({ labels: ["imo", "q"], unverified: ["U", "V"] })).toBe(
      "## 👀 マージ前に見てほしい点が3つあります",
    );
  });

  test("counts ten points or more with the counter that has no limit", () => {
    expect(
      headlineOf({ labels: Array.from({ length: 10 }, () => "q" as const) }),
    ).toBe("## 👀 マージ前に見てほしい点が10件あります");
  });

  test.each(["imo", "nits"] as const)(
    "tells that %s does not stop the merge",
    (label) => {
      expect(headlineOf({ labels: [label] })).toBe(
        "## ✅ マージを止める指摘はありません",
      );
    },
  );

  test("agrees with the note that asks to check the findings that are not handed off", () => {
    const input: Partial<ReviewBodyInput> = {
      labels: ["imo", "nits"],
      inlineCount: 2,
      unhanded: { count: 2, reason: "minor_only" },
    };

    expect(headlineOf(input)).toBe(
      "## 👀 自動の修正に渡していない指摘が2件あります",
    );
    expect(composeReviewBody(bodyInput(input))).toContain(
      "マージの前に、人が確認してください。",
    );
  });

  test.each<[string, Partial<ReviewBodyInput>, string]>([
    [
      "a finding that must be fixed",
      { labels: ["must"] },
      "## 🛑 マージ前に直す点が1件あります",
    ],
    [
      "a question",
      { labels: ["q"] },
      "## 👀 マージ前に見てほしい点が1つあります",
    ],
    [
      "a pull request that moved",
      { labels: ["imo"], moved: true },
      "## ⚠️ レビューの後に PR が更新されました",
    ],
  ])(
    "puts %s before the findings that are not handed off",
    (_case, input, expected) => {
      expect(
        headlineOf({ ...input, unhanded: { count: 1, reason: "head_moved" } }),
      ).toBe(expected);
    },
  );

  test("does not give good news about a commit that is no longer the head", () => {
    expect(headlineOf({ moved: true })).toBe(
      "## ⚠️ レビューの後に PR が更新されました",
    );
  });

  test("keeps the points to look at when the pull request moved", () => {
    expect(headlineOf({ moved: true, unverified: ["U"] })).toBe(
      "## 👀 マージ前に見てほしい点が1つあります",
    );
  });

  test("tells that there is no finding", () => {
    expect(headlineOf({})).toBe("## ✅ 指摘はありません");
  });
});

describe("composeReviewBody", () => {
  test("puts the markers first, then the headline, the summary and the footer", () => {
    expect(composeReviewBody(bodyInput())).toBe(
      [
        `${FACTORY_POST_MARKER}\n<!-- afktory-review:post-1 -->`,
        "## ✅ 指摘はありません",
        "The change is small.",
        `<sub>afktory による自動レビュー ・ コードを動かして確認 ・ 対象 ${SHA}</sub>`,
      ].join("\n\n"),
    );
  });

  test("puts every part in order", () => {
    const body = composeReviewBody(
      bodyInput({
        moved: true,
        stopReason: "R",
        completion: "stopped",
        labels: ["imo", "nits"],
        inlineCount: 1,
        findings: [
          {
            label: "nits",
            depth: null,
            title: "T",
            path: "a.ts",
            line: null,
            body: "B",
            checked: [],
          },
        ],
        unverified: ["U", "V"],
        checked: ["C", "D"],
      }),
    );

    expect(body).toBe(
      [
        `${FACTORY_POST_MARKER}\n<!-- afktory-review:post-1 -->`,
        "## ⚠️ レビューを最後まで終えていません",
        "The change is small.",
        "指摘は、NITS が1件、IMO が1件です（行コメント1件、本文1件）。",
        "レビューした後に PR の先頭が動きました。このレビューは、最後の行に書いた対象のコミットについてのものです。\nコードを動かして確認している途中で、止めました。",
        "途中で止めた理由（エージェントが書いた文）:\n\nR",
        "> [!IMPORTANT]\n> AI では確認できなかった点です。\n> - U\n> - V",
        "### 行コメントのほかの指摘",
        "**[NITS]** T\n`a.ts`\n\nB",
        "<details>\n<summary>レビュー全体で確認したこと</summary>\n\n- C\n- D\n\n</details>",
        `<sub>afktory による自動レビュー ・ 対象 ${SHA}</sub>`,
      ].join("\n\n"),
    );
  });

  test("lists the files whose diff was not read, after what was not checked", () => {
    const body = composeReviewBody(
      bodyInput({ unverified: ["U"], unreadFiles: ["src/a.ts", "we`ird.ts"] }),
    );

    expect(body).toContain(
      [
        "> [!IMPORTANT]\n> AI では確認できなかった点です。\n> - U",
        [
          "> [!WARNING]",
          "> このレビューは、PR で変わったファイルのうち2件の差分を読んでいません。ファクトリーが、差分を返した記録から数えました。",
          "> - `src/a.ts`",
          "> - ``we`ird.ts``",
        ].join("\n"),
      ].join("\n\n"),
    );
  });

  test("lists the files whose diff was not read up to the limit, and counts the rest", () => {
    const files = Array.from(
      { length: UNREAD_FILES_SHOWN + 2 },
      (_, index) => `f${index}.ts`,
    );

    const body = composeReviewBody(bodyInput({ unreadFiles: files }));

    expect([
      body.includes(`\`f${UNREAD_FILES_SHOWN - 1}.ts\``),
      body.includes(`\`f${UNREAD_FILES_SHOWN}.ts\``),
      body.includes("> - ほか2件"),
    ]).toEqual([true, false, true]);
  });

  test("writes no section when every changed file was read", () => {
    expect(composeReviewBody(bodyInput())).not.toContain("[!WARNING]");
  });

  test("tells the findings that are not handed off, with the reason, next to the counts", () => {
    expect(
      composeReviewBody(
        bodyInput({
          labels: ["imo", "nits"],
          inlineCount: 2,
          unhanded: { count: 2, reason: "head_moved" },
        }),
      ),
    ).toContain(
      "（行コメント）。\n\n指摘2件は、自動の修正に渡していません。理由: PR の先頭がレビューしたコミットから動いていた。マージの前に、人が確認してください。\n\n",
    );
  });

  test("tells that all the findings are inline", () => {
    expect(
      composeReviewBody(bodyInput({ labels: ["imo"], inlineCount: 1 })),
    ).toContain("指摘は、IMO が1件です（行コメント）。");
  });

  test("does not tell the place of the findings when all of them are in the body", () => {
    expect(
      composeReviewBody(
        bodyInput({
          labels: ["imo"],
          findings: [
            {
              label: "imo",
              depth: null,
              title: "T",
              path: null,
              line: null,
              body: "B",
              checked: [],
            },
          ],
        }),
      ),
    ).toContain("\n\n指摘は、IMO が1件です。\n\n");
  });

  test("names the findings in the body without the line comments when there are none", () => {
    expect(
      composeReviewBody(
        bodyInput({
          labels: ["imo"],
          findings: [
            {
              label: "imo",
              depth: null,
              title: "T",
              path: null,
              line: null,
              body: "B",
              checked: [],
            },
          ],
        }),
      ),
    ).toContain("\n\n### 指摘\n\n**[IMO]** T");
  });

  test.each<[string, NonNullable<ReviewBodyInput["previous"]>, string]>([
    [
      "all of them are fixed",
      { total: 2, verdicts: ["fixed", "fixed"] },
      "前の指摘2件は、すべて直りました。",
    ],
    [
      "the only one is fixed",
      { total: 1, verdicts: ["fixed"] },
      "前の指摘1件は、直りました。",
    ],
    [
      "they end in different ways",
      {
        total: 7,
        verdicts: [
          "not_fixed",
          "withdrawn",
          "decline_accepted",
          "answered",
          "fixed",
          "decline_rejected",
        ],
      },
      "前の指摘7件の結果は、直った1件、質問が解けた1件、見送りに同意した1件、取り下げた1件、残っている2件、確認していない1件です。",
    ],
    [
      "one has no result",
      { total: 2, verdicts: ["fixed"] },
      "前の指摘2件の結果は、直った1件、確認していない1件です。",
    ],
  ])(
    "tells the results of the previous findings in one sentence when %s",
    (_case, previous, sentence) => {
      expect(composeReviewBody(bodyInput({ previous }))).toContain(
        `\n\n${sentence}\n\n`,
      );
    },
  );

  test("tells that there is no new finding after the results of the previous ones", () => {
    expect(
      composeReviewBody(
        bodyInput({
          previous: { total: 1, verdicts: ["fixed"] },
          unverified: ["U"],
        }),
      ),
    ).toContain("\n\n前の指摘1件は、直りました。新しい指摘はありません。\n\n");
  });

  test("tells the findings of this time apart from the previous ones", () => {
    expect(
      composeReviewBody(
        bodyInput({
          previous: { total: 1, verdicts: ["not_fixed"] },
          labels: ["imo"],
          inlineCount: 1,
        }),
      ),
    ).toContain(
      "前の指摘1件の結果は、残っている1件です。今回の指摘は、IMO が1件です（行コメント）。",
    );
  });

  test("tells that there is no finding when the headline tells another thing", () => {
    expect(composeReviewBody(bodyInput({ unverified: ["U"] }))).toContain(
      "\n\n指摘はありません。\n\n",
    );
  });

  test.each(["stopped", "partial"] as const)(
    "does not tell that there is no finding for a review that is %s",
    (completion) => {
      expect(composeReviewBody(bodyInput({ completion }))).not.toContain(
        "指摘はありません",
      );
    },
  );

  test("says that a read-only review did not run the code, and that the pull request does not allow it", () => {
    expect(
      composeReviewBody(bodyInput({ executed: false, readOnly: true })),
    ).toContain(
      "\n\nコードは動かさず読んだだけです。この PR は、コードを動かす条件を満たしていません。\n\n",
    );
  });

  test.each<[ReadOnlyReason, string]>([
    ["other_author", "ラベルを付けた人が書いた PR ではないためです。"],
    ["fork", "フォークから出した PR のためです。"],
    [
      "label_read_late",
      "ラベルを付けてから読むまでに15分を過ぎ、どのコミットへの依頼か分からなかったためです。PR のラベルを付け直すと、コードを動かせるレビューを、もう一度始めます。",
    ],
    [
      "head_moved",
      "ラベルを付けた後に、PR の先頭が動いたためです。PR のラベルを付け直すと、コードを動かせるレビューを、もう一度始めます。",
    ],
    [
      "others_reply",
      "ほかの人の返信を受けて始めたレビューのためです。PR のラベルを付け直すと、コードを動かせるレビューを、もう一度始めます。",
    ],
    [
      "model_only_reads",
      "レビューに使う GPT のモデルでは、このリポジトリのコードをまだ動かせないためです。",
    ],
  ])(
    "says why a review only read the code, and what helps: %s",
    (readOnlyReason, text) => {
      expect(
        composeReviewBody(
          bodyInput({ executed: false, readOnly: true, readOnlyReason }),
        ),
      ).toContain(`\n\nコードは動かさず読んだだけです。${text}\n\n`);
    },
  );

  test("says near the conclusion that the code could be run but was not, and not in the footer", () => {
    const body = composeReviewBody(bodyInput({ ranPrCode: false }));

    expect([
      body.includes("\n\nコードは動かせましたが、動かさずに終えました。\n\n"),
      body.includes("コードを動かして確認"),
    ]).toEqual([true, false]);
  });

  test("keeps the text of a report from before the answer on whether the code was run", () => {
    expect(composeReviewBody(bodyInput({ ranPrCode: null }))).toBe(
      composeReviewBody(bodyInput({ ranPrCode: true })),
    );
  });

  test("says that the code was not run, with the reason of the agent as it is", () => {
    expect(
      composeReviewBody(
        bodyInput({
          executed: false,
          completion: "stopped",
          stopReason: "Not safe.\n\nSecond",
        }),
      ),
    ).toContain(
      "\n\nコードは動かさず読んだだけです。\n\nコードを動かさなかった理由（エージェントが書いた文）:\n\nNot safe.\n\nSecond\n\n",
    );
  });

  test("does not let a summary that ends in a list make code of the reason into a paragraph", () => {
    const stopReason = preparePostText(
      "    @victim",
      { folders: [], people: [], userName: "" },
      "block",
    ).text;
    const body = composeReviewBody(bodyInput({ stopReason, summary: "- a" }));

    expect(visibleMentions(renderLikeGithub(body))).toEqual([]);
  });

  test("does not let the text of the agent close the folded part", () => {
    const item = preparePostText(
      "a</details>b",
      { folders: [], people: [], userName: "" },
      "inline",
    ).text;
    const body = composeReviewBody(bodyInput({ checked: [item] }));

    expect(body.split("</details>")).toHaveLength(2);
  });

  test("leaves out the alert and the folded part when there is nothing to put in them", () => {
    const body = composeReviewBody(bodyInput());

    expect([body.includes("[!IMPORTANT]"), body.includes("<details>")]).toEqual(
      [false, false],
    );
  });

  test("writes the commit without a code span, so that GitHub makes a link of it", () => {
    expect(composeReviewBody(bodyInput())).not.toContain(`\`${SHA}`);
  });

  test("writes a finding with its weight and title, its place, and its body", () => {
    const body = composeReviewBody(
      bodyInput({
        findings: [
          {
            label: "must",
            depth: null,
            title: "Null dereference",
            path: "src/a.ts",
            line: 7,
            body: "It throws.\n\n```ts\nif (a) b();\n```",
            checked: [],
          },
        ],
      }),
    );

    expect(body).toContain(
      "**[MUST]** Null dereference\n`src/a.ts:7`\n\nIt throws.\n\n```ts\nif (a) b();\n```",
    );
  });

  test("folds what was checked for a finding in the body", () => {
    const body = composeReviewBody(
      bodyInput({
        findings: [
          {
            label: "imo",
            depth: null,
            title: "T",
            path: null,
            line: null,
            body: "B",
            checked: ["C"],
          },
        ],
      }),
    );

    expect(body).toContain(
      "**[IMO]** T\n\nB\n\n<details>\n<summary>確認したこと</summary>\n\n- C\n\n</details>\n\n<sub>",
    );
  });

  test("writes only the path for a finding on a whole file", () => {
    const body = composeReviewBody(
      bodyInput({
        findings: [
          {
            label: "nits",
            depth: null,
            title: "Naming",
            path: "src/b.ts",
            line: null,
            body: "b",
            checked: [],
          },
        ],
      }),
    );

    expect(body).toContain("**[NITS]** Naming\n`src/b.ts`\n\nb");
  });

  test("writes no place for a finding without a path", () => {
    const body = composeReviewBody(
      bodyInput({
        findings: [
          {
            label: "imo",
            depth: null,
            title: "Split the pull request",
            path: null,
            line: null,
            body: "Too many topics.",
            checked: [],
          },
        ],
      }),
    );

    expect(body).toContain(
      "**[IMO]** Split the pull request\n\nToo many topics.",
    );
  });

  test("puts a path with a backtick into a code span that holds it", () => {
    const body = composeReviewBody(
      bodyInput({
        findings: [
          {
            label: "nits",
            depth: null,
            title: "t",
            path: "a`b.ts",
            line: 1,
            body: "",
            checked: [],
          },
        ],
      }),
    );

    expect(body).toContain("t\n``a`b.ts:1``");
  });

  test("writes only the headline when the body and the place of a finding are empty", () => {
    const body = composeReviewBody(
      bodyInput({
        findings: [
          {
            label: "nits",
            depth: null,
            title: "t",
            path: null,
            line: null,
            body: "",
            checked: [],
          },
        ],
      }),
    );

    expect(
      body.endsWith(`\n\n**[NITS]** t\n\n${reviewFooter(bodyInput())}`),
    ).toBe(true);
  });

  test("drops the last findings and counts them when the body would be too long", () => {
    const long = "x".repeat(REVIEW_BODY_MAX_LENGTH);
    const body = composeReviewBody(
      bodyInput({
        findings: [
          {
            label: "imo",
            depth: null,
            title: "a",
            path: null,
            line: null,
            body: `first ${long}`,
            checked: [],
          },
          {
            label: "imo",
            depth: null,
            title: "b",
            path: null,
            line: null,
            body: `second ${long}`,
            checked: [],
          },
        ],
      }),
    );

    expect(body).toContain("長いため2件の指摘を省きました。");
  });

  test("keeps the findings that fit and drops only the rest", () => {
    const long = "x".repeat(REVIEW_BODY_MAX_LENGTH - 100);
    const body = composeReviewBody(
      bodyInput({
        findings: [
          {
            label: "imo",
            depth: null,
            title: "a",
            path: null,
            line: null,
            body: "short one",
            checked: [],
          },
          {
            label: "imo",
            depth: null,
            title: "b",
            path: null,
            line: null,
            body: `long ${long}`,
            checked: [],
          },
        ],
      }),
    );

    expect(body).toContain("short one");
    expect(body).toContain("長いため1件の指摘を省きました。");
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

describe("isFinalReviewPost", () => {
  test("is final for a refusal that used up the attempts", () => {
    expect(isFinalReviewPost(post({ attempts: MAX_POST_ATTEMPTS }))).toBe(true);
  });

  test("is not final for a refusal with attempts left", () => {
    expect(isFinalReviewPost(post({ attempts: 1 }))).toBe(false);
  });

  test("is not final for a rate limit, whatever the attempts", () => {
    expect(
      isFinalReviewPost(
        post({ reason: "rate_limited", attempts: MAX_POST_ATTEMPTS }),
      ),
    ).toBe(false);
  });

  test("is final for an unknown outcome that was given up", () => {
    expect(
      isFinalReviewPost(post({ state: "unknown", reason: "unknown_expired" })),
    ).toBe(true);
  });

  test("is not final for an unknown outcome that is still checked", () => {
    expect(
      isFinalReviewPost(post({ state: "unknown", reason: "unknown_outcome" })),
    ).toBe(false);
  });

  test("is not final for a review that was posted", () => {
    expect(isFinalReviewPost(post({ state: "posted", reason: null }))).toBe(
      false,
    );
  });
});

describe("isFactoryReviewBody", () => {
  test("knows a body with the marker of any post", () => {
    expect(isFactoryReviewBody(`text\n${reviewMarker("another")}`)).toBe(true);
  });

  test("does not take a body of a person", () => {
    expect(isFactoryReviewBody("Looks good to me")).toBe(false);
  });
});

describe("pendingStatusDescription", () => {
  test("says that there are findings, with the short commit", () => {
    expect(pendingStatusDescription(SHA)).toBe("指摘があります (a1b2c3d)");
  });
});

describe("REVIEW_DRAFT_WATCH_MS", () => {
  test("is thirty days", () => {
    expect(REVIEW_DRAFT_WATCH_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });
});

describe("the text of the agent in the body and in the comment", () => {
  const names = { folders: [], people: [], userName: "" };
  const prose = (text: string): string => preparePostText(text, names).text;

  test("a summary that ends in an open fence does not swallow the rest of the body", () => {
    const body = composeReviewBody(
      bodyInput({
        summary: prose("Done.\n\n```\nopen @victim"),
        unverified: ["Not run"],
      }),
    );

    expect(textOutsideCode(renderLikeGithub(body))).toContain(
      "指摘はありません。",
    );
  });

  test("a finding that ends in an open fence does not swallow the next finding", () => {
    const body = composeReviewBody(
      bodyInput({
        findings: [
          {
            label: "imo",
            depth: null,
            title: prose("First"),
            path: null,
            line: null,
            body: prose("See:\n\n~~~\nopen"),
            checked: [],
          },
          {
            label: "nits",
            depth: null,
            title: prose("Second"),
            path: null,
            line: null,
            body: prose("b"),
            checked: [],
          },
        ],
      }),
    );

    expect(textOutsideCode(renderLikeGithub(body))).toContain("Second");
  });

  test("an unverified item that has a tag keeps the list", () => {
    const body = composeReviewBody(
      bodyInput({
        unverified: [
          preparePostText("<details> open", names, "inline").text,
          preparePostText("Second item", names, "inline").text,
        ],
      }),
    );

    expect(body).toContain("> - &lt;details> open\n> - Second item");
  });

  test("a body that ends in an open fence is closed before the next part", () => {
    const body = composeReviewBody(
      bodyInput({
        summary: prose("Look:\n\n```\nhidden"),
        unverified: ["Not run"],
      }),
    );

    expect(body).toContain("hidden\n````\n\n指摘はありません。");
  });

  test("a finding that ends in an open suggestion is closed and keeps the marker out of it", () => {
    const comment = composeFindingComment({
      label: "nits",
      depth: null,
      title: prose("Use a constant"),
      body: prose("Try this.\n\n```suggestion\nreturn LIMIT;"),
      checked: [],
      postId: "post-1",
      index: 0,
    });

    expect(comment.split("\n").slice(-3)).toEqual([
      "```suggestion",
      "return LIMIT;",
      "````",
    ]);
  });

  test("the marker of the post comes before the text of the agent in the comment", () => {
    const comment = composeFindingComment({
      label: "nits",
      depth: null,
      title: prose("Title"),
      body: prose("Body"),
      checked: [],
      postId: "post-1",
      index: 0,
    });

    expect(comment.indexOf(findingMarker("post-1", 0))).toBeLessThan(
      comment.indexOf("Title"),
    );
  });

  test("the marker of the post comes before the text of the agent in the body", () => {
    const body = composeReviewBody(
      bodyInput({ summary: prose("The summary") }),
    );

    expect(body.indexOf(reviewMarker("post-1"))).toBeLessThan(
      body.indexOf("The summary"),
    );
  });

  test("a marker that the agent forged is removed, so that only the real one is left", () => {
    const body = composeReviewBody(
      bodyInput({
        summary: prose("x\n<!-- afktory-review:forged -->\ny"),
      }),
    );

    expect(body.split("<!-- afktory-review:").length - 1).toBe(1);
  });

  test("the marker of the post stays hidden in the drawn body", () => {
    const body = composeReviewBody(bodyInput());

    expect(textOutsideCode(renderLikeGithub(body))).toContain(
      reviewMarker("post-1"),
    );
  });

  test("a marker that the agent forged in a comment is removed, so that only the real one is left", () => {
    const comment = composeFindingComment({
      label: "nits",
      depth: null,
      title: prose("Title"),
      body: prose("x\n<!-- afktory-review:forged#0 -->\ny"),
      checked: [],
      postId: "post-1",
      index: 1,
    });

    expect(comment.split("<!-- afktory-review:").length - 1).toBe(1);
  });
});

describe("matchInlineComments", () => {
  const plan = [
    { index: 0, path: "src/a.ts", line: 3 },
    { index: 2, path: "src/b.ts", line: 8 },
  ];

  // 行のコメントとして GitHub が返す本文。印は、ファクトリーが書いたものである。
  const bodyOf = (postId: string, index: number) =>
    composeFindingComment({
      label: "imo",
      depth: null,
      title: "t",
      body: "b",
      checked: [],
      postId,
      index,
    });

  test("ties each comment to the finding that its marker names", () => {
    const matched = matchInlineComments(plan, "post-1", [
      { nodeId: "C1", path: "src/a.ts", body: bodyOf("post-1", 0) },
      { nodeId: "C2", path: "src/b.ts", body: bodyOf("post-1", 2) },
    ]);

    expect([...matched]).toEqual([
      ["C1", 0],
      ["C2", 2],
    ]);
  });

  test("ties two findings on the same path and line to their own indexes", () => {
    const matched = matchInlineComments(
      [
        { index: 0, path: "src/a.ts", line: 9 },
        { index: 1, path: "src/a.ts", line: 9 },
      ],
      "post-1",
      [
        { nodeId: "C1", path: "src/a.ts", body: bodyOf("post-1", 0) },
        { nodeId: "C2", path: "src/a.ts", body: bodyOf("post-1", 1) },
      ],
    );

    expect([...matched]).toEqual([
      ["C1", 0],
      ["C2", 1],
    ]);
  });

  test("ties by the marker even when GitHub returns the comments in another order", () => {
    const matched = matchInlineComments(
      [
        { index: 0, path: "src/a.ts", line: 9 },
        { index: 1, path: "src/a.ts", line: 9 },
      ],
      "post-1",
      [
        { nodeId: "C2", path: "src/a.ts", body: bodyOf("post-1", 1) },
        { nodeId: "C1", path: "src/a.ts", body: bodyOf("post-1", 0) },
      ],
    );

    expect([...matched]).toEqual([
      ["C2", 1],
      ["C1", 0],
    ]);
  });

  test("ties the comments that are left when the review has fewer comments than the plan", () => {
    const matched = matchInlineComments(plan, "post-1", [
      { nodeId: "C2", path: "src/b.ts", body: bodyOf("post-1", 2) },
    ]);

    expect([...matched]).toEqual([["C2", 2]]);
  });

  test("ties nothing when there is no plan", () => {
    expect(
      matchInlineComments(null, "post-1", [
        { nodeId: "C1", path: "src/a.ts", body: bodyOf("post-1", 0) },
      ]).size,
    ).toBe(0);
  });

  test("ties nothing when the marker has the id of another post", () => {
    const matched = matchInlineComments(plan, "post-1", [
      { nodeId: "C1", path: "src/a.ts", body: bodyOf("post-2", 0) },
    ]);

    expect(matched.size).toBe(0);
  });

  test("ties nothing when the index is not in the plan", () => {
    const matched = matchInlineComments(plan, "post-1", [
      { nodeId: "C1", path: "src/a.ts", body: bodyOf("post-1", 1) },
    ]);

    expect(matched.size).toBe(0);
  });

  test("ties nothing when the path differs from the planned path of the index", () => {
    const matched = matchInlineComments(plan, "post-1", [
      { nodeId: "C1", path: "src/b.ts", body: bodyOf("post-1", 0) },
    ]);

    expect(matched.size).toBe(0);
  });

  test("ties none of the comments that name the same index", () => {
    const matched = matchInlineComments(plan, "post-1", [
      { nodeId: "C1", path: "src/a.ts", body: bodyOf("post-1", 0) },
      { nodeId: "C2", path: "src/a.ts", body: bodyOf("post-1", 0) },
      { nodeId: "C3", path: "src/b.ts", body: bodyOf("post-1", 2) },
    ]);

    expect([...matched]).toEqual([["C3", 2]]);
  });

  test("counts a comment of the wrong path as a claim of its index", () => {
    const matched = matchInlineComments(plan, "post-1", [
      { nodeId: "C1", path: "src/a.ts", body: bodyOf("post-1", 0) },
      { nodeId: "C2", path: "src/zzz.ts", body: bodyOf("post-1", 0) },
    ]);

    expect(matched.size).toBe(0);
  });

  test("ties nothing for a body of the old form, which has no index", () => {
    const matched = matchInlineComments(plan, "post-1", [
      {
        nodeId: "C1",
        path: "src/a.ts",
        body: `${FACTORY_POST_MARKER}\n${reviewMarker("post-1")}\n**[IMO]** t`,
      },
    ]);

    expect(matched.size).toBe(0);
  });

  test("ties nothing for a body without the marker", () => {
    const matched = matchInlineComments(plan, "post-1", [
      { nodeId: "C1", path: "src/a.ts", body: "Looks wrong." },
    ]);

    expect(matched.size).toBe(0);
  });
});
