import { describe, expect, test } from "bun:test";

import {
  FALLBACK_FIX_REPLY_BODY,
  limitedReplyBody,
} from "@/server/domain/change-request";
import { SYMLINK_MODE, type TreeChange } from "@/server/domain/ci-files";
import { ABSENT_MODE } from "@/server/domain/ci-files.test-support";
import {
  canSkipFixRereview,
  changesOnlyDocsAndTests,
  consentedRevisionPushes,
  FIX_REREVIEW_REFUSALS,
  fixConsentedHead,
  type FixConsentFacts,
  fixDiffBase,
  type FixDiffFacts,
  type FixRereviewRecordFacts,
  isFixRereviewOutcome,
  judgeFixRereviewFromPullRequest,
  judgeFixRereviewFromRecords,
  judgeSkippedRereview,
  lightAnswerOf,
  type LightFixFacts,
  type RevisionPush,
} from "@/server/domain/finding-fix-rereview";
import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import type {
  FindingLabel,
  ReviewReport,
} from "@/server/domain/pull-request-review";
import { NO_TEST_SCAN } from "@/server/domain/review-flags.test-support";

const REVIEWED = "a".repeat(40);
const PUSHED = "b".repeat(40);
const OTHER = "c".repeat(40);

// すべての条件が成り立つ材料。1つずつ外して、理由を確かめる。
function facts(
  overrides: Partial<FixRereviewRecordFacts> = {},
): FixRereviewRecordFacts {
  return {
    settings: { reviewFindingFix: true },
    reviewStatus: "reported",
    currentReview: true,
    originStatus: "in_review",
    ageMs: 0,
    ...overrides,
  };
}

describe("judgeSkippedRereview", () => {
  const ON = { reviewFindingFix: true, pullRequestReview: true };

  test.each([
    ["every condition holds", ON, true, null],
    [
      "the setting of the review is off",
      { ...ON, pullRequestReview: false },
      true,
      "settings_off",
    ],
    [
      "the setting of the finding fix is off",
      { ...ON, reviewFindingFix: false },
      true,
      "settings_off",
    ],
    ["another review took its place", ON, false, "superseded"],
  ] as const)("answers when %s", (_case, settings, currentReview, expected) => {
    expect(judgeSkippedRereview({ settings, currentReview })).toBe(expected);
  });
});

describe("judgeFixRereviewFromRecords", () => {
  test("goes on to read the pull request when every condition holds", () => {
    expect(judgeFixRereviewFromRecords(facts())).toEqual({
      kind: "read_pull_request",
    });
  });

  test("refuses when the setting of the finding fix is off", () => {
    expect(
      judgeFixRereviewFromRecords(
        facts({ settings: { reviewFindingFix: false } }),
      ),
    ).toEqual({ kind: "refuse", reason: "setting_off" });
  });

  test("refuses when the review item is done", () => {
    expect(
      judgeFixRereviewFromRecords(facts({ reviewStatus: "done" })),
    ).toEqual({ kind: "refuse", reason: "review_closed" });
  });

  test("refuses when the review item is canceled", () => {
    expect(
      judgeFixRereviewFromRecords(facts({ reviewStatus: "canceled" })),
    ).toEqual({ kind: "refuse", reason: "review_closed" });
  });

  test("refuses when the review is no longer the current one", () => {
    expect(
      judgeFixRereviewFromRecords(facts({ currentReview: false })),
    ).toEqual({ kind: "refuse", reason: "review_superseded" });
  });

  test.each(["merge_checking", "done", "canceled", "failed"] as const)(
    "refuses when the origin item is %s",
    (originStatus) => {
      expect(judgeFixRereviewFromRecords(facts({ originStatus }))).toEqual({
        kind: "refuse",
        reason: "origin_ended",
      });
    },
  );

  test("refuses when the origin item is gone", () => {
    expect(judgeFixRereviewFromRecords(facts({ originStatus: null }))).toEqual({
      kind: "refuse",
      reason: "origin_ended",
    });
  });

  test.each(["todo", "running", "paused", "in_review"] as const)(
    "does not refuse when the origin item is %s",
    (originStatus) => {
      expect(
        judgeFixRereviewFromRecords(facts({ originStatus })).kind,
      ).not.toBe("refuse");
    },
  );

  test.each([
    "todo",
    "on_hold",
    "running",
    "paused",
    "awaiting_input",
  ] as const)("waits while the origin item is %s", (originStatus) => {
    expect(judgeFixRereviewFromRecords(facts({ originStatus }))).toEqual({
      kind: "wait",
    });
  });

  test("reads the pull request once the origin item is back in review", () => {
    expect(
      judgeFixRereviewFromRecords(facts({ originStatus: "in_review" })).kind,
    ).toBe("read_pull_request");
  });

  test("refuses for the window before it waits for the origin item", () => {
    expect(
      judgeFixRereviewFromRecords(
        facts({ originStatus: "running", ageMs: POST_WINDOW_MS + 1 }),
      ),
    ).toEqual({ kind: "refuse", reason: "window_expired" });
  });

  test("refuses after the window of the post has passed", () => {
    expect(
      judgeFixRereviewFromRecords(facts({ ageMs: POST_WINDOW_MS + 1 })),
    ).toEqual({ kind: "refuse", reason: "window_expired" });
  });

  test("still reads the pull request at the end of the window", () => {
    expect(
      judgeFixRereviewFromRecords(facts({ ageMs: POST_WINDOW_MS })).kind,
    ).toBe("read_pull_request");
  });

  test.each([
    "todo",
    "on_hold",
    "running",
    "paused",
    "awaiting_input",
    "failed",
    "in_review",
  ] as const)("waits while the review item is %s", (reviewStatus) => {
    expect(judgeFixRereviewFromRecords(facts({ reviewStatus }))).toEqual({
      kind: "wait",
    });
  });

  test("refuses for the setting before it waits for the review item", () => {
    expect(
      judgeFixRereviewFromRecords(
        facts({
          settings: { reviewFindingFix: false },
          reviewStatus: "running",
        }),
      ),
    ).toEqual({ kind: "refuse", reason: "setting_off" });
  });

  test("refuses for a closed review item before it checks the origin item", () => {
    expect(
      judgeFixRereviewFromRecords(
        facts({ reviewStatus: "done", originStatus: "done" }),
      ),
    ).toEqual({ kind: "refuse", reason: "review_closed" });
  });
});

// すべての条件が成り立つ PR の姿。
function openPullRequest(
  overrides: Partial<{
    headSha: string | null;
    approved: boolean | null;
    autoMerge: boolean | null;
  }> = {},
): {
  readonly state: "open";
  readonly headSha: string | null;
  readonly approved: boolean | null;
  readonly autoMerge: boolean | null;
} {
  return {
    state: "open",
    headSha: PUSHED,
    approved: false,
    autoMerge: false,
    ...overrides,
  };
}

function judge(
  overrides: Partial<
    Parameters<typeof judgeFixRereviewFromPullRequest>[0]
  > = {},
) {
  return judgeFixRereviewFromPullRequest({
    settings: { reviewFindingFix: true, pullRequestReview: true },
    pullRequest: openPullRequest(),
    label: "trusted",
    pushedSha: PUSHED,
    resolutions: [],
    ...overrides,
  });
}

describe("judgeFixRereviewFromPullRequest", () => {
  test("starts when every condition holds", () => {
    expect(judge()).toBeNull();
  });

  test("starts when only conflict resolutions moved the head after the fix", () => {
    expect(
      judge({
        pullRequest: openPullRequest({ headSha: OTHER }),
        resolutions: [{ headSha: PUSHED, pushedSha: OTHER }],
      }),
    ).toBeNull();
  });

  test("refuses when a person pushed after the conflict resolution", () => {
    expect(
      judge({
        pullRequest: openPullRequest({ headSha: OTHER }),
        resolutions: [{ headSha: PUSHED, pushedSha: "e".repeat(40) }],
      }),
    ).toBe("head_moved");
  });

  test("still refuses an approved pull request after a conflict resolution", () => {
    expect(
      judge({
        pullRequest: openPullRequest({ headSha: OTHER, approved: true }),
        resolutions: [{ headSha: PUSHED, pushedSha: OTHER }],
      }),
    ).toBe("approved");
  });

  test("refuses when the pull request cannot be read", () => {
    expect(judge({ pullRequest: null })).toBe("pull_request_unreadable");
  });

  test("refuses when the pull request is closed", () => {
    expect(judge({ pullRequest: { state: "closed" } })).toBe(
      "pull_request_closed",
    );
  });

  test("refuses when the pull request is merged", () => {
    expect(judge({ pullRequest: { state: "merged" } })).toBe(
      "pull_request_closed",
    );
  });

  test("refuses when the setting of the finding fix is off", () => {
    expect(
      judge({
        settings: { reviewFindingFix: false, pullRequestReview: true },
      }),
    ).toBe("setting_off");
  });

  test("waits when the setting of the pull request review is off", () => {
    expect(
      judge({
        settings: { reviewFindingFix: true, pullRequestReview: false },
      }),
    ).toBe("wait");
  });

  test("refuses when the label was removed", () => {
    expect(judge({ label: "label_missing" })).toBe("label_missing");
  });

  test("refuses when someone else put the label on", () => {
    expect(judge({ label: "label_not_yours" })).toBe("label_not_yours");
  });

  test("waits when the person who put the label on cannot be verified", () => {
    expect(judge({ label: "label_unverified" })).toBe("wait_label_unverified");
  });

  test("refuses when the head is not the commit the fix run pushed", () => {
    expect(judge({ pullRequest: openPullRequest({ headSha: OTHER }) })).toBe(
      "head_moved",
    );
  });

  test("refuses when the head cannot be read", () => {
    expect(judge({ pullRequest: openPullRequest({ headSha: null }) })).toBe(
      "head_moved",
    );
  });

  test("refuses when the pull request is approved", () => {
    expect(judge({ pullRequest: openPullRequest({ approved: true }) })).toBe(
      "approved",
    );
  });

  test("waits when the approval cannot be read", () => {
    expect(judge({ pullRequest: openPullRequest({ approved: null }) })).toBe(
      "wait_state_unreadable",
    );
  });

  test("refuses when auto-merge is set", () => {
    expect(judge({ pullRequest: openPullRequest({ autoMerge: true }) })).toBe(
      "auto_merge",
    );
  });

  test("waits when the auto-merge setting cannot be read", () => {
    expect(judge({ pullRequest: openPullRequest({ autoMerge: null }) })).toBe(
      "wait_state_unreadable",
    );
  });

  test("refuses for the switch before it looks at the state", () => {
    expect(
      judge({
        settings: { reviewFindingFix: false, pullRequestReview: true },
        pullRequest: openPullRequest({ approved: true }),
      }),
    ).toBe("setting_off");
  });
});

// すべての条件が成り立つ材料。
function consent(overrides: Partial<FixConsentFacts> = {}): FixConsentFacts {
  return {
    findings: [{ reviewMode: "executing", reviewedHeadSha: REVIEWED }],
    preparedHeadSha: REVIEWED,
    pushedSha: PUSHED,
    ...overrides,
  };
}

describe("fixConsentedHead", () => {
  test("extends the consent to the commit the fix run pushed", () => {
    expect(fixConsentedHead(consent())).toBe(PUSHED);
  });

  test("does not extend it when the fix run carried no finding", () => {
    expect(fixConsentedHead(consent({ findings: [] }))).toBeNull();
  });

  test("does not extend it when the review was read-only", () => {
    expect(
      fixConsentedHead(
        consent({
          findings: [{ reviewMode: "read_only", reviewedHeadSha: REVIEWED }],
        }),
      ),
    ).toBeNull();
  });

  test("does not extend it when the review run is gone", () => {
    expect(
      fixConsentedHead(
        consent({
          findings: [{ reviewMode: null, reviewedHeadSha: REVIEWED }],
        }),
      ),
    ).toBeNull();
  });

  test("does not extend it when one of the reviews was read-only", () => {
    expect(
      fixConsentedHead(
        consent({
          findings: [
            { reviewMode: "executing", reviewedHeadSha: REVIEWED },
            { reviewMode: "read_only", reviewedHeadSha: REVIEWED },
          ],
        }),
      ),
    ).toBeNull();
  });

  test("does not extend it when the fix run started from another head than the reviewed one", () => {
    expect(fixConsentedHead(consent({ preparedHeadSha: OTHER }))).toBeNull();
  });

  test("does not extend it when one finding was reviewed at another head", () => {
    expect(
      fixConsentedHead(
        consent({
          findings: [
            { reviewMode: "executing", reviewedHeadSha: REVIEWED },
            { reviewMode: "executing", reviewedHeadSha: OTHER },
          ],
        }),
      ),
    ).toBeNull();
  });

  test("does not extend it when the head of the preparation is unknown", () => {
    expect(fixConsentedHead(consent({ preparedHeadSha: null }))).toBeNull();
  });

  test("does not extend it when the fix run also read the log of the failed CI", () => {
    expect(fixConsentedHead(consent({ carriedCiFix: true }))).toBeNull();
  });

  test("does not extend it when the pushed commit is not recorded", () => {
    expect(fixConsentedHead(consent({ pushedSha: null }))).toBeNull();
  });
});

describe("consentedRevisionPushes", () => {
  const FINDING = {
    kind: "review_finding",
    finding: { reviewMode: "executing", reviewedHeadSha: REVIEWED },
  } as const;

  function pushOf(entries: RevisionPush["entries"]): RevisionPush {
    return { headSha: REVIEWED, pushedSha: PUSHED, entries };
  }

  test.each<[string, RevisionPush["entries"]]>([
    ["a request of a person", [{ kind: "screen", finding: null }]],
    ["a comment on GitHub", [{ kind: "review_comment", finding: null }]],
    [
      "a conflict resolution of a person",
      [{ kind: "conflict", finding: null }],
    ],
    [
      "a conflict resolution of the factory",
      [{ kind: "auto_conflict", finding: null }],
    ],
    ["a finding of a review that could run the code", [FINDING]],
    [
      "all of them together",
      [
        { kind: "screen", finding: null },
        { kind: "issue_comment", finding: null },
        { kind: "conflict", finding: null },
        FINDING,
      ],
    ],
  ])("counts a push that carried %s", (_what, entries) => {
    expect(consentedRevisionPushes([pushOf(entries)])).toEqual([
      { headSha: REVIEWED, pushedSha: PUSHED },
    ]);
  });

  test.each<[string, RevisionPush["entries"]]>([
    ["nothing", []],
    ["an unknown kind", [{ kind: null, finding: null }]],
    ["a fix of the failed CI", [{ kind: "auto_ci", finding: null }]],
    [
      "a fix of the failed CI next to a request of a person",
      [
        { kind: "screen", finding: null },
        { kind: "auto_ci", finding: null },
      ],
    ],
    [
      "a finding without its origin",
      [{ kind: "review_finding", finding: null }],
    ],
    [
      "a finding of a read-only review",
      [
        {
          kind: "review_finding",
          finding: { reviewMode: "read_only", reviewedHeadSha: REVIEWED },
        },
      ],
    ],
    [
      "a finding of a review that is gone",
      [
        {
          kind: "review_finding",
          finding: { reviewMode: null, reviewedHeadSha: REVIEWED },
        },
      ],
    ],
    [
      "a finding of a review of another head",
      [
        {
          kind: "review_finding",
          finding: { reviewMode: "executing", reviewedHeadSha: OTHER },
        },
      ],
    ],
    [
      "one bad entry among good ones",
      [
        { kind: "screen", finding: null },
        FINDING,
        { kind: null, finding: null },
      ],
    ],
  ])("does not count a push that carried %s", (_what, entries) => {
    expect(consentedRevisionPushes([pushOf(entries)])).toEqual([]);
  });

  test("keeps the good pushes next to a bad one", () => {
    expect(
      consentedRevisionPushes([
        pushOf([]),
        {
          headSha: PUSHED,
          pushedSha: OTHER,
          entries: [{ kind: "screen", finding: null }],
        },
      ]),
    ).toEqual([{ headSha: PUSHED, pushedSha: OTHER }]);
  });
});

// すべての条件が成り立つ材料。1つずつ外して、差分だけで判断させないことを確かめる。
function diffFacts(overrides: Partial<FixDiffFacts> = {}): FixDiffFacts {
  return {
    previous: { headSha: REVIEWED, trusted: true, ranCode: true },
    fix: consent(),
    headSha: PUSHED,
    ...overrides,
  };
}

describe("fixDiffBase", () => {
  test("lets the triage judge from the diff since the head the previous review ran", () => {
    expect(fixDiffBase(diffFacts())).toBe(REVIEWED);
  });

  test("does not let it when there is no previous review", () => {
    expect(fixDiffBase(diffFacts({ previous: null }))).toBeNull();
  });

  test("does not let it when the previous review did not run the code", () => {
    expect(
      fixDiffBase(
        diffFacts({
          previous: { headSha: REVIEWED, trusted: true, ranCode: false },
        }),
      ),
    ).toBeNull();
  });

  test("does not let it when the previous review is not passed to the rereview", () => {
    expect(
      fixDiffBase(
        diffFacts({
          previous: { headSha: REVIEWED, trusted: false, ranCode: true },
        }),
      ),
    ).toBeNull();
  });

  test("does not let it when the fix run is not known", () => {
    expect(fixDiffBase(diffFacts({ fix: null }))).toBeNull();
    expect(fixDiffBase(diffFacts({ fix: undefined }))).toBeNull();
  });

  test("does not let it when the fix run started from another head than the previous review", () => {
    // ほかのコミットが、前のレビューと修正の実行の間に入った。
    expect(
      fixDiffBase(
        diffFacts({
          fix: consent({
            findings: [{ reviewMode: "executing", reviewedHeadSha: OTHER }],
            preparedHeadSha: OTHER,
          }),
        }),
      ),
    ).toBeNull();
  });

  test("does not let it when the head is not the commit the fix run pushed", () => {
    expect(fixDiffBase(diffFacts({ headSha: OTHER }))).toBeNull();
  });

  test("does not let it when the consent is not extended to the pushed commit", () => {
    expect(
      fixDiffBase(
        diffFacts({
          fix: consent({
            findings: [{ reviewMode: "read_only", reviewedHeadSha: REVIEWED }],
          }),
        }),
      ),
    ).toBeNull();
  });
});

function nitsReport(
  labels: readonly FindingLabel[] = ["nits", "nits"],
  overrides: Partial<ReviewReport> = {},
): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "Small points.",
    findings: labels.map((label) => ({
      path: "src/cache.ts",
      line: 1,
      label,
      depth: null,
      aspect: null,
      title: "Name",
      body: "The name is vague.",
      checked: [],
    })),
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: REVIEWED,
    mode: "executing",
    executed: true,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
    ...overrides,
  };
}

// `nits` 2件を、どちらも直した材料。1つずつ外して、省かないことを確かめる。
function lightFix(overrides: Partial<LightFixFacts> = {}): LightFixFacts {
  return {
    report: nitsReport(),
    previousFindingCount: 0,
    entries: [
      { findingIndex: 0, answer: "fixed" as const },
      { findingIndex: 1, answer: "fixed" as const },
    ],
    resolvedConflict: false,
    relabelKept: false,
    ...overrides,
  };
}

describe("canSkipFixRereview", () => {
  test("skips it when every finding is a nit and all were fixed", () => {
    expect(canSkipFixRereview(lightFix(), true)).toBe(true);
  });

  test.each(["fixed", "declined"] as const)(
    "skips it when an imo was %s",
    (answer) => {
      const facts = lightFix({
        report: nitsReport(["nits", "imo"]),
        entries: [
          { findingIndex: 0, answer: "fixed" },
          { findingIndex: 1, answer },
        ],
      });

      expect(canSkipFixRereview(facts, true)).toBe(true);
    },
  );

  test("does not skip it when the fix changed more than documents and tests", () => {
    expect(canSkipFixRereview(lightFix(), false)).toBe(false);
  });

  test("skips it when the findings of the review before are all settled", () => {
    const report = nitsReport(undefined, {
      previous: {
        reviewId: "review-0",
        verdicts: [{ index: 0, verdict: "fixed" }],
      },
    });

    expect(
      canSkipFixRereview(lightFix({ report, previousFindingCount: 1 }), true),
    ).toBe(true);
  });

  test.each<[string, Partial<LightFixFacts>]>([
    ["the report cannot be read", { report: null }],
    ["the review found nothing", { report: nitsReport([]), entries: [] }],
    ["a finding is a must", { report: nitsReport(["nits", "must"]) }],
    [
      "an imo has no answer",
      {
        report: nitsReport(["nits", "imo"]),
        entries: [
          { findingIndex: 0, answer: "fixed" },
          { findingIndex: 1, answer: null },
        ],
      },
    ],
    [
      "a nit was declined",
      {
        entries: [
          { findingIndex: 0, answer: "fixed" },
          { findingIndex: 1, answer: "declined" },
        ],
      },
    ],
    ["a finding is a question", { report: nitsReport(["nits", "q"]) }],
    [
      "the review stopped",
      { report: nitsReport(undefined, { outcome: "stopped" }) },
    ],
    [
      "the report was cut",
      { report: nitsReport(undefined, { truncated: true }) },
    ],
    [
      "the CI had failed when the review started",
      { report: nitsReport(undefined, { ciFailed: true, aspects: null }) },
    ],
    [
      "a finding of the review before remains",
      {
        report: nitsReport(undefined, {
          previous: {
            reviewId: "review-0",
            verdicts: [{ index: 0, verdict: "not_fixed" }],
          },
        }),
        previousFindingCount: 1,
      },
    ],
    [
      "a finding of the review before has no verdict",
      {
        report: nitsReport(undefined, {
          previous: { reviewId: "review-0", verdicts: [] },
        }),
        previousFindingCount: 1,
      },
    ],
    ["the findings before cannot be counted", { previousFindingCount: null }],
    [
      "a nit was only answered",
      {
        entries: [
          { findingIndex: 0, answer: "fixed" as const },
          { findingIndex: 1, answer: null },
        ],
      },
    ],
    [
      "a finding was not carried",
      { entries: [{ findingIndex: 0, answer: "fixed" as const }] },
    ],
    [
      "the fix carried something else",
      {
        entries: [
          { findingIndex: 0, answer: "fixed" as const },
          { findingIndex: 1, answer: "fixed" as const },
          { findingIndex: null, answer: "fixed" as const },
        ],
      },
    ],
    ["the fix resolved a conflict", { resolvedConflict: true }],
    ["the label was put on again", { relabelKept: true }],
  ])("does not skip it (%s)", (_case, overrides) => {
    expect(canSkipFixRereview(lightFix(overrides), true)).toBe(false);
  });
});

describe("changesOnlyDocsAndTests", () => {
  const change = (
    path: string,
    overrides: Partial<TreeChange> = {},
  ): TreeChange => ({
    status: "M",
    path,
    oldMode: "100644",
    newMode: "100644",
    deleted: 0,
    ...overrides,
  });

  test("holds for documents and tests", () => {
    expect(
      changesOnlyDocsAndTests(
        [
          change("docs/a.md"),
          change("docs/a.md", { deleted: 3 }),
          change("docs/old.md", {
            status: "D",
            newMode: ABSENT_MODE,
            deleted: 9,
          }),
          change("src/a.small.test.ts"),
          change("src/b.small.test.ts", { status: "A", oldMode: ABSENT_MODE }),
        ],
        NO_TEST_SCAN,
      ),
    ).toBe(true);
  });

  test.each([
    ["code", change("src/a.ts")],
    ["an instruction to the agent", change("CLAUDE.md")],
    ["a setting", change("tsconfig.json")],
    ["a CI file", change(".github/workflows/ci.yml")],
    ["a generated file", change("bun.lock")],
    ["a helper of tests, whose content is not checked", change("e2e/a.ts")],
    [
      "a deleted test",
      change("src/a.small.test.ts", {
        status: "D",
        newMode: ABSENT_MODE,
        deleted: 9,
      }),
    ],
    ["a test that lost a line", change("src/a.small.test.ts", { deleted: 1 })],
    [
      "a test whose lines could not be counted",
      change("src/a.small.test.ts", { deleted: null }),
    ],
    ["a setting named like a test", change("tsconfig.spec.json")],
    ["an e2e test, which the checks may not run", change("e2e/a.e2e.ts")],
    ["a test in a language that is not scanned", change("__tests__/test_a.py")],
    ["a link", change("docs/a.md", { newMode: SYMLINK_MODE })],
  ])("does not hold for %s", (_case, extra) => {
    expect(
      changesOnlyDocsAndTests([change("docs/a.md"), extra], NO_TEST_SCAN),
    ).toBe(false);
  });

  test.each([
    ["skips a test", { skipped: ["a.test.ts"], unread: [] }],
    ["could not be read", { skipped: [], unread: ["a.test.ts"] }],
  ])("does not hold when a test file %s", (_case, scan) => {
    expect(changesOnlyDocsAndTests([change("a.test.ts")], scan)).toBe(false);
  });

  test("does not hold when nothing changed", () => {
    expect(changesOnlyDocsAndTests([], NO_TEST_SCAN)).toBe(false);
  });
});

describe("lightAnswerOf", () => {
  test.each([
    ["fix", "Renamed it.", "fixed"],
    ["fix", limitedReplyBody("budget_exceeded"), null],
    ["fix", FALLBACK_FIX_REPLY_BODY, null],
    ["decline", "It is on purpose.", "declined"],
    ["answer", "Yes.", null],
  ] as const)("reads %s (%s)", (kind, body, expected) => {
    expect(lightAnswerOf({ kind, body })).toBe(expected);
  });

  test("gives nothing without a reply", () => {
    expect(lightAnswerOf(null)).toBeNull();
  });
});

describe("isFixRereviewOutcome", () => {
  test.each(["started", "nits_fixed"])("accepts %s", (outcome) => {
    expect(isFixRereviewOutcome(outcome)).toBe(true);
  });

  test.each(FIX_REREVIEW_REFUSALS)("accepts the refusal %s", (reason) => {
    expect(isFixRereviewOutcome(reason)).toBe(true);
  });

  test("rejects an unknown value", () => {
    expect(isFixRereviewOutcome("handed_off")).toBe(false);
  });
});
