import { describe, expect, test } from "bun:test";

import {
  REPLY_POST_STATES,
  type ReplyPost,
  type ReplyPostReason,
  type ReplyPostState,
} from "@/server/domain/github-reply";
import {
  MAX_POST_ATTEMPTS,
  POST_RETRY_DELAY_MS,
} from "@/server/domain/post-attempt";
import {
  canBeginReplyPost,
  canBeginReviewPost,
  canSettleReplyPost,
  canSettleReviewPost,
  canWriteThreadResolve,
  NO_POST,
  recordedStates,
  REPLY_POST_TRANSITIONS,
  REVIEW_POST_TRANSITIONS,
  THREAD_RESOLVE_TRANSITIONS,
} from "@/server/domain/post-transition";
import {
  isRequestableSkip,
  isReviewPostDue,
  REVIEW_POST_STATES,
  type ReviewPost,
  type ReviewPostReason,
  type ReviewPostState,
} from "@/server/domain/review-post";

const NOW = new Date("2026-12-17T09:00:00.000Z");
const LONG_AGO = new Date(NOW.getTime() - POST_RETRY_DELAY_MS);

function reviewPost(
  state: ReviewPostState,
  reason: ReviewPostReason | null = null,
  overrides: Partial<ReviewPost> = {},
): ReviewPost {
  return {
    state,
    reason,
    attempts: 1,
    url: null,
    draft: false,
    headMoved: null,
    status: null,
    updatedAt: LONG_AGO,
    ...overrides,
  };
}

function replyPost(
  state: ReplyPostState,
  reason: ReplyPostReason | null = null,
  overrides: Partial<ReplyPost> = {},
): ReplyPost {
  return {
    state,
    reason,
    attempts: 1,
    url: null,
    updatedAt: LONG_AGO,
    ...overrides,
  };
}

// 状態ごとの、ありうる理由。`failed` と `unknown` は、理由で扱いが変わるので、代表の理由を付ける。
const REVIEW_REASON: Record<ReviewPostState, ReviewPostReason | null> = {
  waiting_pending_review: "factory_draft",
  posting: null,
  posted: null,
  posted_draft: null,
  held: "local_path",
  skipped: "before_enabled",
  failed: "rejected",
  unknown: "unknown_outcome",
  discarded: null,
};

describe("REVIEW_POST_TRANSITIONS", () => {
  test("names the moves of a review post", () => {
    expect(REVIEW_POST_TRANSITIONS).toEqual({
      begin: {
        from: [NO_POST, "waiting_pending_review", "failed"],
        to: ["posting"],
      },
      settle: {
        from: [NO_POST, "waiting_pending_review", "failed"],
        to: ["held", "skipped", "waiting_pending_review"],
      },
      complete: {
        from: ["posting", "unknown"],
        to: ["posted", "posted_draft"],
      },
      fail: { from: ["posting"], to: ["failed", "unknown"] },
      release: { from: ["posting"], to: ["waiting_pending_review"] },
      abandonStale: { from: ["posting"], to: ["unknown"] },
      confirmAbsent: { from: ["unknown"], to: ["failed"] },
      expireUnknown: { from: ["unknown"], to: ["unknown"] },
      markDraftSubmitted: { from: ["posted_draft"], to: ["posted"] },
      markDraftDiscarded: { from: ["posted_draft"], to: ["discarded"] },
      requestPost: { from: ["skipped"], to: [NO_POST] },
    });
  });

  test("lets only a skipped post be asked for, as isRequestableSkip does", () => {
    expect(
      REVIEW_POST_STATES.filter((state) =>
        isRequestableSkip(reviewPost(state, "before_enabled")),
      ),
    ).toEqual([...REVIEW_POST_TRANSITIONS.requestPost.from]);
  });
});

describe("REPLY_POST_TRANSITIONS", () => {
  test("names the moves of a reply post", () => {
    expect(REPLY_POST_TRANSITIONS).toEqual({
      begin: { from: [NO_POST, "failed"], to: ["posting"] },
      settle: { from: [NO_POST, "failed"], to: ["held", "skipped"] },
      complete: { from: ["posting"], to: ["posted"] },
      fail: { from: ["posting"], to: ["failed"] },
      abandonStale: { from: ["posting"], to: ["failed"] },
    });
  });

  test("ends an abandoned reply as failed, where a review waits as unknown", () => {
    expect([
      REPLY_POST_TRANSITIONS.abandonStale.to,
      REVIEW_POST_TRANSITIONS.abandonStale.to,
    ]).toEqual([["failed"], ["unknown"]]);
  });
});

describe("THREAD_RESOLVE_TRANSITIONS", () => {
  test("names the move of the resolve of a thread", () => {
    expect(THREAD_RESOLVE_TRANSITIONS).toEqual({
      write: {
        from: [NO_POST, "failed"],
        to: ["resolved", "skipped", "failed"],
      },
    });
  });
});

describe("recordedStates", () => {
  test("drops the start of no record", () => {
    expect(recordedStates([NO_POST, "failed"])).toEqual(["failed"]);
  });
});

describe("canBeginReviewPost", () => {
  test("begins a review that has no record", () => {
    expect(canBeginReviewPost(null, NOW)).toBe(true);
  });

  test.each(REVIEW_POST_STATES)("answers for the state %s", (state) => {
    // 扱う状態のうち、結果が分からない記録だけは、書く権利を渡さない。
    const expected = state === "waiting_pending_review" || state === "failed";

    expect(
      canBeginReviewPost(reviewPost(state, REVIEW_REASON[state]), NOW),
    ).toBe(expected);
  });

  test("does not begin a refusal before the delay", () => {
    expect(
      canBeginReviewPost(
        reviewPost("failed", "rejected", { updatedAt: NOW }),
        NOW,
      ),
    ).toBe(false);
  });

  test("does not begin a refusal after the last attempt", () => {
    expect(
      canBeginReviewPost(
        reviewPost("failed", "rejected", { attempts: MAX_POST_ATTEMPTS }),
        NOW,
      ),
    ).toBe(false);
  });

  test("handles an unknown outcome in the round, though it may not begin", () => {
    expect(isReviewPostDue(reviewPost("unknown", "unknown_outcome"), NOW)).toBe(
      true,
    );
  });
});

describe("canSettleReviewPost", () => {
  test("settles a review that has no record", () => {
    expect(canSettleReviewPost(null)).toBe(true);
  });

  test.each(REVIEW_POST_STATES)("answers for the state %s", (state) => {
    const expected = state === "waiting_pending_review" || state === "failed";

    expect(canSettleReviewPost({ state })).toBe(expected);
  });

  test("settles a refusal whatever the delay and the attempts", () => {
    expect(
      canSettleReviewPost(
        reviewPost("failed", "rejected", {
          updatedAt: NOW,
          attempts: MAX_POST_ATTEMPTS,
        }),
      ),
    ).toBe(true);
  });
});

describe("canBeginReplyPost", () => {
  test("begins a reply that has no record", () => {
    expect(canBeginReplyPost(null, NOW)).toBe(true);
  });

  test.each(REPLY_POST_STATES)(
    "answers for the state %s with a rejection behind it",
    (state) => {
      const reason = state === "failed" ? "rejected" : null;

      expect(canBeginReplyPost(replyPost(state, reason), NOW)).toBe(
        state === "failed",
      );
    },
  );

  test("does not begin a failure whose outcome is unknown", () => {
    expect(canBeginReplyPost(replyPost("failed", "unknown_outcome"), NOW)).toBe(
      false,
    );
  });

  test("does not begin a rejection before the delay", () => {
    expect(
      canBeginReplyPost(
        replyPost("failed", "rejected", { updatedAt: NOW }),
        NOW,
      ),
    ).toBe(false);
  });

  test("does not begin a rejection after the last attempt", () => {
    expect(
      canBeginReplyPost(
        replyPost("failed", "rejected", { attempts: MAX_POST_ATTEMPTS }),
        NOW,
      ),
    ).toBe(false);
  });

  test("begins a rate limit whatever the attempts", () => {
    expect(
      canBeginReplyPost(
        replyPost("failed", "rate_limited", { attempts: MAX_POST_ATTEMPTS }),
        NOW,
      ),
    ).toBe(true);
  });
});

describe("canSettleReplyPost", () => {
  test("settles a reply that has no record", () => {
    expect(canSettleReplyPost(null)).toBe(true);
  });

  test.each(["rejected", "rate_limited"] as const)(
    "settles a failure that was %s",
    (reason) => {
      expect(canSettleReplyPost({ state: "failed", reason })).toBe(true);
    },
  );

  test("does not settle a failure whose outcome is unknown", () => {
    expect(
      canSettleReplyPost({ state: "failed", reason: "unknown_outcome" }),
    ).toBe(false);
  });

  test.each(REPLY_POST_STATES.filter((state) => state !== "failed"))(
    "does not settle a reply in the state %s",
    (state) => {
      expect(canSettleReplyPost({ state, reason: null })).toBe(false);
    },
  );
});

describe("canWriteThreadResolve", () => {
  test("writes a thread that was not tried", () => {
    expect(canWriteThreadResolve(null)).toBe(true);
  });

  test.each([
    ["failed", true],
    ["resolved", false],
    ["skipped", false],
  ] as const)("answers for the state %s", (state, expected) => {
    expect(canWriteThreadResolve({ state })).toBe(expected);
  });
});
