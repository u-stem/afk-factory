import { describe, expect, test } from "bun:test";

import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import {
  FINDING_FIX_LIMIT,
  type FindingLabel,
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

function finding(label: FindingLabel = "imo"): ReviewFinding {
  return {
    path: "src/cache.ts",
    line: 12,
    label,
    depth: null,
    aspect: null,
    title: "Reads the cache twice",
    body: "The second read can see a stale value.",
    checked: [],
  };
}

function report(overrides: Partial<ReviewReport> = {}): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "Found a problem.",
    findings: [finding()],
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: HEAD,
    mode: "executing",
    executed: true,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
    ...overrides,
  };
}

// 「指摘の自動修正」を切った設定。
const OFF = { reviewFindingFix: false, findingFixLimit: FINDING_FIX_LIMIT };

// すべての条件が成り立つ材料。1つずつ外して、理由を確かめる。
function facts(
  overrides: Partial<HandoffRecordFacts> = {},
): HandoffRecordFacts {
  return {
    report: report(),
    settings: { reviewFindingFix: true, findingFixLimit: FINDING_FIX_LIMIT },
    reviewStatus: "reported",
    origin: {
      verified: true,
      current: true,
      status: "in_review",
      kind: "feature",
    },
    trusted: true,
    allowedMode: "executing",
    post: "passed",
    ageMs: 0,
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
      textGate: false,
    });
  });

  test("goes on with the findings that a report kept after it left something out", () => {
    expect(
      judgeHandoffFromRecords(facts({ report: report({ truncated: true }) }))
        .kind,
    ).toBe("read_pull_request");
  });

  test("goes on with the findings of a review that stopped without running the code", () => {
    const stopped = report({
      outcome: "stopped",
      stopReason: "Did not read the test diff it would run.",
      executed: false,
    });
    expect(judgeHandoffFromRecords(facts({ report: stopped }))).toEqual({
      kind: "read_pull_request",
      report: stopped,
      textGate: false,
    });
  });

  test("applies the other checks to a stopped review with findings", () => {
    expect(
      judgeHandoffFromRecords(
        facts({
          report: report({ outcome: "stopped" }),
          settings: OFF,
        }),
      ),
    ).toEqual({ kind: "refuse", reason: "setting_off" });
    expect(
      judgeHandoffFromRecords(
        facts({ report: report({ outcome: "stopped" }), rounds: 3 }),
      ),
    ).toEqual({ kind: "refuse", reason: "minor_only" });
  });

  test("asks for the text gate when the post did not pass it", () => {
    expect(judgeHandoffFromRecords(facts({ post: "unchecked" }))).toEqual({
      kind: "read_pull_request",
      report: report(),
      textGate: true,
    });
  });

  test("hands off at the end of the window", () => {
    expect(judgeHandoffFromRecords(facts({ ageMs: POST_WINDOW_MS })).kind).toBe(
      "read_pull_request",
    );
  });

  test("refuses a review that finished after the window", () => {
    expect(
      judgeHandoffFromRecords(facts({ ageMs: POST_WINDOW_MS + 1 })),
    ).toEqual({ kind: "refuse", reason: "window_expired" });
  });

  test.each<[string, Partial<HandoffRecordFacts>, HandoffRefusal]>([
    ["no report that can be read", { report: null }, "incomplete_report"],
    [
      "a stopped review without findings",
      { report: report({ outcome: "stopped", findings: [] }) },
      "incomplete_report",
    ],
    [
      "a stopped review of a pull request that the factory did not make",
      {
        report: report({ outcome: "stopped" }),
        origin: null,
        settings: OFF,
      },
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
      "a report that left something out and kept no finding",
      { report: report({ findings: [], truncated: true }) },
      "incomplete_report",
    ],
    ["the switch turned off", { settings: OFF }, "setting_off"],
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
      "a review of a pull request that may only be read",
      { trusted: false, allowedMode: "read_only" },
      "read_only_review",
    ],
    [
      "a chain that may hold text of others",
      { trusted: false },
      "untrusted_chain",
    ],
    [
      "such a chain when the last review only read because of its model",
      {
        trusted: false,
        report: {
          ...report(),
          mode: "read_only",
          readOnlyReason: "model_only_reads",
        },
      },
      "untrusted_chain",
    ],
    [
      "a draft that the person threw away",
      { post: "discarded" },
      "post_discarded",
    ],
    ["a post that was held", { post: "held" }, "post_held"],
    ...(["merge_checking", "done", "canceled", "failed"] as const).map(
      (status): [string, Partial<HandoffRecordFacts>, HandoffRefusal] => [
        `an item that ended as ${status}`,
        {
          origin: {
            verified: true,
            current: true,
            status,
            kind: "feature",
          },
        },
        "origin_not_in_review",
      ],
    ),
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
    [
      "the limit of the rounds",
      {
        rounds: FINDING_FIX_LIMIT,
        report: report({ findings: [finding("must")] }),
      },
      "limit_reached",
    ],
    [
      "findings that are all minor, after two rounds were handed off",
      { rounds: 2 },
      "minor_only",
    ],
    [
      "findings that are all questions, in a re-review after one round was handed off",
      { rounds: 1, report: report({ findings: [finding("q")] }) },
      "questions_only",
    ],
  ])("refuses for %s", (_case, overrides, reason) => {
    expect(judgeHandoffFromRecords(facts(overrides))).toEqual({
      kind: "refuse",
      reason,
    });
  });

  test("hands off at the round before the limit", () => {
    expect(
      judgeHandoffFromRecords(
        facts({
          rounds: FINDING_FIX_LIMIT - 1,
          report: report({ findings: [finding("must")] }),
        }),
      ).kind,
    ).toBe("read_pull_request");
  });

  test.each<FindingLabel>(["imo", "nits", "q"])(
    "refuses a %s finding alone after two rounds were handed off",
    (label) => {
      expect(
        judgeHandoffFromRecords(
          facts({ rounds: 2, report: report({ findings: [finding(label)] }) }),
        ),
      ).toEqual({ kind: "refuse", reason: "minor_only" });
    },
  );

  test.each<FindingLabel[]>([["imo"], ["nits"], ["imo", "nits"]])(
    "hands off %p findings in a re-review after one round was handed off",
    (...labels) => {
      const minor = report({ findings: labels.map(finding) });

      expect(
        judgeHandoffFromRecords(facts({ rounds: 1, report: minor })),
      ).toEqual({ kind: "read_pull_request", report: minor, textGate: false });
    },
  );

  test("hands off the questions together with a minor finding in a re-review after one round was handed off", () => {
    const mixed = report({ findings: [finding("q"), finding("nits")] });

    expect(
      judgeHandoffFromRecords(facts({ rounds: 1, report: mixed })),
    ).toEqual({ kind: "read_pull_request", report: mixed, textGate: false });
  });

  test("waits for the item to take requests before it hands off minor findings in a re-review after one round was handed off", () => {
    expect(
      judgeHandoffFromRecords(
        facts({
          rounds: 1,
          origin: {
            verified: true,
            current: true,
            status: "running",
            kind: "feature",
          },
        }),
      ),
    ).toEqual({ kind: "wait" });
  });

  test("hands off every finding when a must is among them after a round was handed off", () => {
    const withMust = report({
      findings: [finding("must"), finding("imo"), finding("nits")],
    });

    expect(
      judgeHandoffFromRecords(facts({ rounds: 1, report: withMust })),
    ).toEqual({ kind: "read_pull_request", report: withMust, textGate: false });
  });

  test.each<FindingLabel>(["imo", "nits", "q"])(
    "hands off a %s finding alone in the first review",
    (label) => {
      expect(
        judgeHandoffFromRecords(
          facts({ report: report({ findings: [finding(label)] }) }),
        ).kind,
      ).toBe("read_pull_request");
    },
  );

  test("names the minor findings, not the limit, when both apply", () => {
    expect(
      judgeHandoffFromRecords(facts({ rounds: FINDING_FIX_LIMIT })),
    ).toEqual({ kind: "refuse", reason: "minor_only" });
  });

  test("refuses minor findings even while the item is running", () => {
    expect(
      judgeHandoffFromRecords(
        facts({
          rounds: 2,
          origin: {
            verified: true,
            current: true,
            status: "running",
            kind: "feature",
          },
        }),
      ),
    ).toEqual({ kind: "refuse", reason: "minor_only" });
  });

  test("names a moved head before the minor findings", () => {
    expect(
      judgeHandoffFromRecords(
        facts({ rounds: 1, lastPushedSha: "b".repeat(40) }),
      ),
    ).toEqual({ kind: "refuse", reason: "head_moved" });
  });

  test("waits for the post before it judges the minor findings", () => {
    expect(
      judgeHandoffFromRecords(facts({ rounds: 1, post: "waiting" })),
    ).toEqual({ kind: "wait" });
  });

  test("waits while the post is not settled", () => {
    expect(judgeHandoffFromRecords(facts({ post: "waiting" }))).toEqual({
      kind: "wait",
    });
  });

  test.each([
    "running",
    "paused",
    "awaiting_input",
    "todo",
    "on_hold",
  ] as const)("waits while the item is %s, and records nothing", (status) => {
    expect(
      judgeHandoffFromRecords(
        facts({
          origin: { verified: true, current: true, status, kind: "feature" },
        }),
      ),
    ).toEqual({ kind: "wait" });
  });

  test("refuses a moved head even while the item is running", () => {
    expect(
      judgeHandoffFromRecords(
        facts({
          lastPushedSha: "b".repeat(40),
          origin: {
            verified: true,
            current: true,
            status: "running",
            kind: "feature",
          },
        }),
      ),
    ).toEqual({ kind: "refuse", reason: "head_moved" });
  });

  test("names the ended item before the head when both fail", () => {
    expect(
      judgeHandoffFromRecords(
        facts({
          lastPushedSha: "b".repeat(40),
          origin: {
            verified: true,
            current: true,
            status: "done",
            kind: "feature",
          },
        }),
      ),
    ).toEqual({ kind: "refuse", reason: "origin_not_in_review" });
  });

  test("names the first condition that fails when several fail", () => {
    expect(
      judgeHandoffFromRecords(facts({ settings: OFF, trusted: false })),
    ).toEqual({ kind: "refuse", reason: "setting_off" });
  });

  test("refuses an untrusted chain before it waits for the post", () => {
    expect(
      judgeHandoffFromRecords(facts({ trusted: false, post: "waiting" })),
    ).toEqual({ kind: "refuse", reason: "untrusted_chain" });
  });
});

describe("postStandingForHandoff", () => {
  test.each<[ReviewPostState, ReturnType<typeof postStandingForHandoff>]>([
    ["posted", "passed"],
    ["held", "held"],
    ["skipped", "unchecked"],
    ["failed", "unchecked"],
    ["discarded", "discarded"],
    ["posted_draft", "waiting"],
    ["posting", "waiting"],
    ["waiting_pending_review", "waiting"],
    ["unknown", "waiting"],
  ])("answers for the state %s", (state, expected) => {
    expect(postStandingForHandoff(state, true, false)).toBe(expected);
  });

  test("has not passed the gate without a record when the posting is off", () => {
    expect(postStandingForHandoff(null, false, false)).toBe("unchecked");
  });

  test("waits without a record when the posting is on", () => {
    expect(postStandingForHandoff(null, true, false)).toBe("waiting");
  });

  test("waits without a record when a human asked for the post, even if the posting is off", () => {
    expect(postStandingForHandoff(null, false, true)).toBe("waiting");
  });

  test("treats a post that a human asked for like any other post once it has a record", () => {
    expect(postStandingForHandoff("posted", false, true)).toBe("passed");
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

  test("waits when it cannot tell who put the label on", () => {
    expect(
      judgeHandoffFromPullRequest({
        pullRequest: OPEN,
        label: "label_unverified",
        reviewedHeadSha: HEAD,
      }),
    ).toBe("wait");
  });

  test("refuses a closed pull request before it waits for the label", () => {
    expect(
      judgeHandoffFromPullRequest({
        pullRequest: { state: "closed", headSha: HEAD },
        label: "label_unverified",
        reviewedHeadSha: HEAD,
      }),
    ).toBe("pull_request_closed");
  });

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

  test("accepts the reason for minor findings that wait for a person", () => {
    expect(isHandoffOutcome("minor_only")).toBe(true);
  });

  test("refuses another word", () => {
    expect(isHandoffOutcome("maybe")).toBe(false);
  });
});
