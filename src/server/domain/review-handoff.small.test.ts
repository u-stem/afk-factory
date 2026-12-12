import { describe, expect, test } from "bun:test";

import {
  FINDING_FIX_LIMIT,
  type ReviewFinding,
  type ReviewReport,
} from "@/server/domain/pull-request-review";
import {
  type HandoffRecordFacts,
  type HandoffRefusal,
  isHandoffOutcome,
  judgeHandoffFromPullRequest,
  judgeHandoffFromRecords,
  postStandingForHandoff,
} from "@/server/domain/review-handoff";
import type { ReviewPostState } from "@/server/domain/review-post";

const HEAD = "a".repeat(40);

function finding(): ReviewFinding {
  return {
    path: "src/cache.ts",
    line: 12,
    severity: "major",
    title: "Reads the cache twice",
    body: "The second read can see a stale value.",
  };
}

function report(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "Found a problem.",
    findings: [finding()],
    unverified: [],
    headSha: HEAD,
    mode: "executing",
    executed: true,
    unstructured: false,
    truncated: false,
    ...overrides,
  };
}

// すべての条件が成り立つ材料。1つずつ外して、理由を確かめる。
function facts(
  overrides: Partial<HandoffRecordFacts> = {},
): HandoffRecordFacts {
  return {
    report: report(),
    settings: { reviewFindingFix: true },
    reviewStatus: "reported",
    origin: {
      verified: true,
      current: true,
      status: "in_review",
      kind: "feature",
    },
    trusted: true,
    post: "settled",
    rounds: 0,
    lastPushedSha: HEAD,
    ...overrides,
  };
}

describe("judgeHandoffFromRecords", () => {
  test("goes on to read the pull request when every condition holds", () => {
    expect(judgeHandoffFromRecords(facts())).toEqual({
      kind: "read_pull_request",
      report: report(),
    });
  });

  test.each<[string, Partial<HandoffRecordFacts>, HandoffRefusal]>([
    ["no report that can be read", { report: null }, "incomplete_report"],
    [
      "a review that did not run to the end",
      { report: report({ outcome: "stopped" }) },
      "incomplete_report",
    ],
    [
      "a report that is not in the fixed form",
      { report: report({ unstructured: true }) },
      "incomplete_report",
    ],
    [
      "a report without findings",
      { report: report({ findings: [] }) },
      "no_findings",
    ],
    [
      "the switch turned off",
      { settings: { reviewFindingFix: false } },
      "setting_off",
    ],
    ["a review that was completed", { reviewStatus: "done" }, "review_closed"],
    [
      "a review that was canceled",
      { reviewStatus: "canceled" },
      "review_closed",
    ],
    [
      "a pull request that the factory did not make",
      { origin: null },
      "not_factory_pull_request",
    ],
    [
      "a repository that cannot be told by the ID",
      {
        origin: {
          verified: false,
          current: true,
          status: "in_review",
          kind: "feature",
        },
      },
      "origin_unverified",
    ],
    [
      "a pull request that is not the current one of the item",
      {
        origin: {
          verified: true,
          current: false,
          status: "in_review",
          kind: "feature",
        },
      },
      "not_current_pull_request",
    ],
    [
      "a chain that may hold text of others",
      { trusted: false },
      "untrusted_chain",
    ],
    [
      "a draft that the person threw away",
      { post: "discarded" },
      "post_discarded",
    ],
    [
      "an item that is not in review",
      {
        origin: {
          verified: true,
          current: true,
          status: "running",
          kind: "feature",
        },
      },
      "origin_not_in_review",
    ],
    [
      "an item of the setup kind",
      {
        origin: {
          verified: true,
          current: true,
          status: "in_review",
          kind: "setup",
        },
      },
      "origin_not_in_review",
    ],
    ["no record of a push", { lastPushedSha: null }, "head_unknown"],
    [
      "a push after the reviewed head",
      { lastPushedSha: "b".repeat(40) },
      "head_moved",
    ],
    ["the limit of the rounds", { rounds: FINDING_FIX_LIMIT }, "limit_reached"],
  ])("refuses for %s", (_case, overrides, reason) => {
    expect(judgeHandoffFromRecords(facts(overrides))).toEqual({
      kind: "refuse",
      reason,
    });
  });

  test("hands off at the round before the limit", () => {
    expect(
      judgeHandoffFromRecords(facts({ rounds: FINDING_FIX_LIMIT - 1 })).kind,
    ).toBe("read_pull_request");
  });

  test("waits while the post is not settled", () => {
    expect(judgeHandoffFromRecords(facts({ post: "waiting" }))).toEqual({
      kind: "wait",
    });
  });

  test("names the first condition that fails when several fail", () => {
    expect(
      judgeHandoffFromRecords(
        facts({ settings: { reviewFindingFix: false }, trusted: false }),
      ),
    ).toEqual({ kind: "refuse", reason: "setting_off" });
  });

  test("refuses an untrusted chain before it waits for the post", () => {
    expect(
      judgeHandoffFromRecords(facts({ trusted: false, post: "waiting" })),
    ).toEqual({ kind: "refuse", reason: "untrusted_chain" });
  });
});

describe("postStandingForHandoff", () => {
  test.each<[ReviewPostState, "settled" | "waiting" | "discarded"]>([
    ["posted", "settled"],
    ["held", "settled"],
    ["skipped", "settled"],
    ["failed", "settled"],
    ["discarded", "discarded"],
    ["posted_draft", "waiting"],
    ["posting", "waiting"],
    ["waiting_pending_review", "waiting"],
    ["unknown", "waiting"],
  ])("answers for the state %s", (state, expected) => {
    expect(postStandingForHandoff(state, true)).toBe(expected);
  });

  test("settles without a record when the posting is off", () => {
    expect(postStandingForHandoff(null, false)).toBe("settled");
  });

  test("waits without a record when the posting is on", () => {
    expect(postStandingForHandoff(null, true)).toBe("waiting");
  });
});

describe("judgeHandoffFromPullRequest", () => {
  const OPEN = { state: "open", headSha: HEAD } as const;

  test("accepts an open pull request with the label and the reviewed head", () => {
    expect(
      judgeHandoffFromPullRequest({
        pullRequest: OPEN,
        label: "trusted",
        reviewedHeadSha: HEAD,
      }),
    ).toBeNull();
  });

  test("refuses a pull request that cannot be read", () => {
    expect(
      judgeHandoffFromPullRequest({
        pullRequest: null,
        label: "trusted",
        reviewedHeadSha: HEAD,
      }),
    ).toBe("pull_request_unreadable");
  });

  test.each(["closed", "merged"] as const)(
    "refuses a %s pull request",
    (state) => {
      expect(
        judgeHandoffFromPullRequest({
          pullRequest: { state, headSha: HEAD },
          label: "trusted",
          reviewedHeadSha: HEAD,
        }),
      ).toBe("pull_request_closed");
    },
  );

  test.each(["label_missing", "label_not_yours"] as const)(
    "refuses for %s",
    (label) => {
      expect(
        judgeHandoffFromPullRequest({
          pullRequest: OPEN,
          label,
          reviewedHeadSha: HEAD,
        }),
      ).toBe(label);
    },
  );

  test("refuses a head that moved after the review", () => {
    expect(
      judgeHandoffFromPullRequest({
        pullRequest: { state: "open", headSha: "b".repeat(40) },
        label: "trusted",
        reviewedHeadSha: HEAD,
      }),
    ).toBe("head_moved");
  });
});

describe("isHandoffOutcome", () => {
  test("accepts the word for a hand-off", () => {
    expect(isHandoffOutcome("handed_off")).toBe(true);
  });

  test("accepts a reason", () => {
    expect(isHandoffOutcome("limit_reached")).toBe(true);
  });

  test("refuses another word", () => {
    expect(isHandoffOutcome("maybe")).toBe(false);
  });
});
