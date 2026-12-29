import { describe, expect, test } from "bun:test";

import {
  type AuditPrePrReview,
  auditPrePrReviews,
  prePrReviewLine,
  prePrReviewNote,
} from "@/server/domain/audit-pre-pr-review";
import type { PrePrReview } from "@/server/domain/pre-pr-review";
import type {
  PrePrFindingDecision,
  PrePrReviewFix,
} from "@/server/domain/pre-pr-review-fix";
import type {
  FindingLabel,
  ReviewFinding,
  ReviewReport,
} from "@/server/domain/pull-request-review";

const HEAD = "b".repeat(40);
const OTHER_HEAD = "c".repeat(40);
const FIXED = "e".repeat(40);
const T0 = new Date("2026-12-20T09:00:00.000Z");
const T1 = new Date("2026-12-20T10:00:00.000Z");

function finding(
  label: FindingLabel = "must",
  overrides: Partial<ReviewFinding> = {},
): ReviewFinding {
  return {
    path: "src/a.ts",
    line: 12,
    label,
    depth: null,
    aspect: null,
    title: "Missing check",
    body: "The value can be null.",
    checked: [],
    ...overrides,
  };
}

function reportOf(
  findings: readonly ReviewFinding[],
  overrides: Partial<ReviewReport> = {},
): ReviewReport {
  return {
    outcome: "reviewed",
    stopReason: null,
    summary: "s",
    findings,
    unverified: [],
    checked: [],
    ciFailed: false,
    aspects: null,
    headSha: HEAD,
    mode: "read_only",
    executed: false,
    ranPrCode: null,
    previous: null,
    unstructured: false,
    truncated: false,
    ...overrides,
  };
}

function reviewed(
  findings: readonly ReviewFinding[],
  overrides: {
    runId?: string;
    headSha?: string;
    createdAt?: Date;
    report?: ReviewReport;
  } = {},
): PrePrReview {
  return {
    runId: overrides.runId ?? "run-1",
    headSha: overrides.headSha ?? HEAD,
    costUsd: 1,
    activeMs: 1000,
    outsideReadCount: 0,
    forcedReason: null,
    createdAt: overrides.createdAt ?? T0,
    outcome: "reviewed",
    reason: null,
    report: overrides.report ?? reportOf(findings),
  };
}

function skipped(reason: "empty_diff" | "budget_short" | "time_short") {
  return {
    runId: "run-1",
    headSha: HEAD,
    costUsd: 0,
    activeMs: 0,
    outsideReadCount: 0,
    forcedReason: null,
    createdAt: T0,
    outcome: "skipped",
    reason,
    report: null,
  } as const satisfies PrePrReview;
}

function failed(reason: "no_report" | "unreadable_record" | "time_cap") {
  return {
    runId: "run-1",
    headSha: HEAD,
    costUsd: 0,
    activeMs: 0,
    outsideReadCount: 0,
    forcedReason: null,
    createdAt: T0,
    outcome: "failed",
    reason,
    report: null,
  } as const satisfies PrePrReview;
}

function fixOf(
  findings: readonly PrePrFindingDecision[],
  reason: "budget_cap" | "verification_failed" | null = null,
): PrePrReviewFix {
  return {
    runId: "run-1",
    headSha: HEAD,
    createdAt: T0,
    state: "finished",
    findings,
    costUsd: 0.4,
    activeMs: 1000,
    ...(reason === null
      ? ({ outcome: "fixed", reason: null, fixedHeadSha: FIXED } as const)
      : ({ outcome: "not_fixed", reason, fixedHeadSha: null } as const)),
  };
}

const STARTED: PrePrReviewFix = {
  runId: "run-1",
  headSha: HEAD,
  createdAt: T0,
  state: "started",
};

function handlingsOf(
  reviews: readonly PrePrReview[],
  fixes: readonly PrePrReviewFix[],
) {
  return auditPrePrReviews({ reviews, fixes }).findings.map(
    (one) => one.handling,
  );
}

describe("auditPrePrReviews: the findings", () => {
  test("returns nothing for no record", () => {
    expect(auditPrePrReviews({ reviews: [], fixes: [] })).toEqual({
      reviews: [],
      findings: [],
    });
  });

  test("reads the content and the place of a finding", () => {
    expect(
      auditPrePrReviews({
        reviews: [reviewed([finding("imo", { path: null, line: null })])],
        fixes: [],
      }).findings[0],
    ).toMatchObject({
      review: "pre_pr",
      index: 0,
      label: "imo",
      depth: null,
      aspect: null,
      path: null,
      line: null,
      title: "Missing check",
      body: "The value can be null.",
    });
  });

  test("keeps the order of the report", () => {
    expect(
      auditPrePrReviews({
        reviews: [
          reviewed([
            finding("nits", { title: "first" }),
            finding("must", { title: "second" }),
          ]),
        ],
        fixes: [],
      }).findings.map((one) => [one.index, one.title]),
    ).toEqual([
      [0, "first"],
      [1, "second"],
    ]);
  });

  test("says a fixed finding was fixed, with the reason of the agent", () => {
    expect(
      handlingsOf(
        [reviewed([finding()])],
        [fixOf([{ status: "fixed", reply: "added the check" }])],
      ),
    ).toEqual([{ kind: "fixed", reply: "added the check" }]);
  });

  test("says a declined finding was declined, with the reason of the agent", () => {
    expect(
      handlingsOf(
        [reviewed([finding()])],
        [fixOf([{ status: "declined", reply: "not a bug" }])],
      ),
    ).toEqual([{ kind: "declined", reply: "not a bug" }]);
  });

  test("says an answered finding was answered, with the answer", () => {
    expect(
      handlingsOf(
        [reviewed([finding("q")])],
        [fixOf([{ status: "answered", reply: "yes, on purpose" }])],
      ),
    ).toEqual([{ kind: "answered", reply: "yes, on purpose" }]);
  });

  test("says an unfixed finding was not fixed, with the reason of the fix stage", () => {
    expect(
      handlingsOf(
        [reviewed([finding()])],
        [fixOf([{ status: "unfixed" }], "budget_cap")],
      ),
    ).toEqual([{ kind: "unfixed", reason: "budget_cap" }]);
  });

  test("says an unfixed finding has no reason when the fix stage recorded none", () => {
    expect(
      handlingsOf([reviewed([finding()])], [fixOf([{ status: "unfixed" }])]),
    ).toEqual([{ kind: "unfixed", reason: null }]);
  });

  test("reads the handling of each finding by its position", () => {
    expect(
      handlingsOf(
        [reviewed([finding(), finding("q")])],
        [
          fixOf([
            { status: "fixed", reply: "a" },
            { status: "answered", reply: "b" },
          ]),
        ],
      ).map((one) => one.kind),
    ).toEqual(["fixed", "answered"]);
  });

  test("says there is no fix record when none exists", () => {
    expect(handlingsOf([reviewed([finding()])], [])).toEqual([
      { kind: "no_fix_record" },
    ]);
  });

  test("does not take the fix record of another commit", () => {
    expect(
      handlingsOf(
        [reviewed([finding()])],
        [{ ...fixOf([{ status: "fixed", reply: "a" }]), headSha: OTHER_HEAD }],
      ),
    ).toEqual([{ kind: "no_fix_record" }]);
  });

  test("does not take the fix record of another run", () => {
    expect(
      handlingsOf(
        [reviewed([finding()])],
        [{ ...fixOf([{ status: "fixed", reply: "a" }]), runId: "run-2" }],
      ),
    ).toEqual([{ kind: "no_fix_record" }]);
  });

  test("says the fix did not finish when only its start is recorded", () => {
    expect(handlingsOf([reviewed([finding()])], [STARTED])).toEqual([
      { kind: "fix_unfinished" },
    ]);
  });

  test("does not let an unreadable fix record look like a decision", () => {
    expect(
      handlingsOf([reviewed([finding()])], [fixOf([], "verification_failed")]),
    ).toEqual([{ kind: "fix_unreadable" }]);
  });

  test("does not let a fix record that lacks this finding look like a decision", () => {
    expect(
      handlingsOf(
        [reviewed([finding(), finding()])],
        [fixOf([{ status: "fixed", reply: "a" }])],
      ).map((one) => one.kind),
    ).toEqual(["fixed", "fix_unreadable"]);
  });

  test("reads no finding from a review that was skipped or failed", () => {
    expect(
      auditPrePrReviews({
        reviews: [
          skipped("budget_short"),
          { ...failed("no_report"), headSha: OTHER_HEAD },
        ],
        fixes: [],
      }).findings,
    ).toEqual([]);
  });
});

describe("auditPrePrReviews: the reviews", () => {
  function summaryOf(
    reviews: readonly PrePrReview[],
    fixes: readonly PrePrReviewFix[] = [],
  ) {
    return auditPrePrReviews({ reviews, fixes }).reviews;
  }

  test("keeps the reason of a skipped review", () => {
    expect(summaryOf([skipped("time_short")])).toEqual([
      { outcome: "skipped", reason: "time_short" },
    ]);
  });

  test("keeps the reason of a failed review", () => {
    expect(summaryOf([failed("time_cap")])).toEqual([
      { outcome: "failed", reason: "time_cap" },
    ]);
  });

  test("keeps the handlings of a review that was done, in the order of the report", () => {
    expect(
      summaryOf(
        [reviewed([finding(), finding("q")])],
        [
          fixOf([
            { status: "fixed", reply: "a" },
            { status: "answered", reply: "b" },
          ]),
        ],
      ),
    ).toEqual([
      {
        outcome: "reviewed",
        countable: true,
        handlings: [
          { kind: "fixed", reply: "a" },
          { kind: "answered", reply: "b" },
        ],
      },
    ]);
  });

  test("says the count is not known for a report that stopped early", () => {
    expect(
      summaryOf([
        reviewed([], { report: reportOf([], { outcome: "stopped" }) }),
      ]),
    ).toEqual([{ outcome: "reviewed", countable: false, handlings: [] }]);
  });

  test("says the count is not known for a report that was cut", () => {
    expect(
      summaryOf([
        reviewed([finding()], {
          report: reportOf([finding()], { truncated: true }),
        }),
      ]),
    ).toMatchObject([{ countable: false }]);
  });

  test("orders the reviews of several commits from the oldest", () => {
    expect(
      summaryOf([
        { ...skipped("time_short"), headSha: OTHER_HEAD, createdAt: T1 },
        failed("no_report"),
      ]).map((one) => one.outcome),
    ).toEqual(["failed", "skipped"]);
  });

  test("orders the reviews of several runs by the time they were recorded", () => {
    expect(
      auditPrePrReviews({
        reviews: [
          reviewed([finding()], { runId: "run-2", createdAt: T1 }),
          reviewed([finding()], { runId: "run-1", createdAt: T0 }),
        ],
        fixes: [],
      }).findings.map((one) => one.round),
    ).toEqual([1, 2]);
  });

  test("numbers every record as a round, whatever its outcome", () => {
    expect(
      auditPrePrReviews({
        reviews: [
          skipped("empty_diff"),
          reviewed([finding()], { headSha: OTHER_HEAD, createdAt: T1 }),
        ],
        fixes: [],
      }).findings.map((one) => [one.round, one.rounds]),
    ).toEqual([[2, 2]]);
  });

  test("takes the fix of the run of each review", () => {
    expect(
      auditPrePrReviews({
        reviews: [
          reviewed([finding()], { runId: "run-1", createdAt: T0 }),
          reviewed([finding()], { runId: "run-2", createdAt: T1 }),
        ],
        fixes: [
          { ...fixOf([{ status: "declined", reply: "r" }]), runId: "run-2" },
        ],
      }).findings.map((one) => one.handling.kind),
    ).toEqual(["no_fix_record", "declined"]);
  });
});

describe("prePrReviewLine", () => {
  const done = (
    handlings: Extract<AuditPrePrReview, { outcome: "reviewed" }>["handlings"],
    countable = true,
  ): AuditPrePrReview => ({ outcome: "reviewed", countable, handlings });

  test("says there is no record", () => {
    expect(prePrReviewLine([])).toBe("記録なし");
  });

  test("says the review found nothing", () => {
    expect(prePrReviewLine([done([])])).toBe("行った。指摘なし");
  });

  test("counts the findings by handling", () => {
    expect(
      prePrReviewLine([
        done([
          { kind: "fixed", reply: "a" },
          { kind: "declined", reply: "b" },
          { kind: "unfixed", reason: null },
          { kind: "answered", reply: "c" },
        ]),
      ]),
    ).toBe("行った。指摘4件（直した1件、直していない2件、回答した1件）");
  });

  test("counts the findings that have no fix record", () => {
    expect(prePrReviewLine([done([{ kind: "no_fix_record" }])])).toBe(
      "行った。指摘1件（直しの記録がない1件）",
    );
  });

  test("counts the findings whose fix did not finish", () => {
    expect(prePrReviewLine([done([{ kind: "fix_unfinished" }])])).toBe(
      "行った。指摘1件（直しの記録が途中のまま1件）",
    );
  });

  test("counts the findings whose fix record could not be read", () => {
    expect(prePrReviewLine([done([{ kind: "fix_unreadable" }])])).toBe(
      "行った。指摘1件（直しの記録を読み戻せなかった1件）",
    );
  });

  test("lists the counts of the decisions before the counts of the gaps", () => {
    expect(
      prePrReviewLine([
        done([{ kind: "no_fix_record" }, { kind: "fixed", reply: "a" }]),
      ]),
    ).toBe("行った。指摘2件（直した1件、直しの記録がない1件）");
  });

  test("does not say there was no finding when the report is not complete", () => {
    expect(prePrReviewLine([done([], false)])).toBe(
      "行った。ただし、報告が最後まで終わっていないか、一部を省いているので、指摘の有無は言えない",
    );
  });

  test("says the findings that were read may not be all", () => {
    expect(prePrReviewLine([done([{ kind: "no_fix_record" }], false)])).toBe(
      "行った。指摘1件を読めた（報告が最後まで終わっていないか、一部を省いているので、全部とは限らない。直しの記録がない1件）",
    );
  });

  test.each([
    ["empty_diff", "行っていない（変更がなかったため）"],
    ["budget_short", "行っていない（1回の実行の残りの金額が足りなかったため）"],
    ["time_short", "行っていない（1回の実行の残りの時間が足りなかったため）"],
  ] as const)("says a review skipped for %s was not done", (reason, text) => {
    expect(prePrReviewLine([{ outcome: "skipped", reason }])).toBe(text);
  });

  test("says a failed review did not finish, with the reason", () => {
    expect(prePrReviewLine([{ outcome: "failed", reason: "time_cap" }])).toBe(
      "終えられなかった（レビューの時間の上限に達したため）",
    );
  });

  test("says a record that could not be read could not be read", () => {
    expect(
      prePrReviewLine([{ outcome: "failed", reason: "unreadable_record" }]),
    ).toBe("記録を読み戻せなかった");
  });

  test.each([
    "diff_unreadable",
    "budget_cap",
    "time_cap",
    "run_limit",
    "extension_mismatch",
    "agent_error",
    "no_report",
  ] as const)("gives a sentence for the failure %s", (reason) => {
    expect(
      prePrReviewLine([{ outcome: "failed", reason }]).startsWith(
        "終えられなかった（",
      ),
    ).toBe(true);
  });

  test("numbers the reviews when there are several", () => {
    expect(
      prePrReviewLine([{ outcome: "skipped", reason: "empty_diff" }, done([])]),
    ).toBe(
      "2回（1回目: 行っていない（変更がなかったため）、2回目: 行った。指摘なし）",
    );
  });

  test("lists at most five reviews and counts the others", () => {
    expect(
      prePrReviewLine(
        Array.from({ length: 7 }, (): AuditPrePrReview => ({
          outcome: "skipped",
          reason: "empty_diff",
        })),
      ).endsWith("、ほか2回）"),
    ).toBe(true);
  });
});

describe("prePrReviewNote", () => {
  test("says there is no record", () => {
    expect(prePrReviewNote([])).toBe("PR 前のレビューの記録は、ありません。");
  });

  test("says the review found nothing", () => {
    expect(
      prePrReviewNote([
        { outcome: "reviewed", countable: true, handlings: [] },
      ]),
    ).toBe("PR 前のレビューの指摘は、ありませんでした。");
  });

  test("does not say nothing was found when a review was not done", () => {
    expect(
      prePrReviewNote([{ outcome: "skipped", reason: "empty_diff" }]),
    ).toBe(
      "PR 前のレビューの指摘の中身は、ありません。結果は、背景の「PR 前のレビュー」の行のとおりです。",
    );
  });

  test("does not say nothing was found when the report is not complete", () => {
    expect(
      prePrReviewNote([
        { outcome: "reviewed", countable: false, handlings: [] },
      ]),
    ).toBe(
      "PR 前のレビューの指摘の中身は、ありません。結果は、背景の「PR 前のレビュー」の行のとおりです。",
    );
  });

  test("does not say nothing was found when one of two reviews was not done", () => {
    expect(
      prePrReviewNote([
        { outcome: "reviewed", countable: true, handlings: [] },
        { outcome: "failed", reason: "no_report" },
      ]),
    ).toBe(
      "PR 前のレビューの指摘の中身は、ありません。結果は、背景の「PR 前のレビュー」の行のとおりです。",
    );
  });
});
