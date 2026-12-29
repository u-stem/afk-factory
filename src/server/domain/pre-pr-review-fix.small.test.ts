import { describe, expect, test } from "bun:test";

import {
  decisionsOf,
  type FinishedPrePrReviewFix,
  fixCountsOf,
  fixSection,
  fixSectionWithheld,
  hasFixedHead,
  hasUnfixedMust,
  openFindingsOf,
  PRE_PR_FIX_LIMITS,
  PRE_PR_FIX_STOP_REASONS,
  type PrePrFindingDecision,
  type PrePrFindingDraft,
  prePrFixCap,
  prePrFixSkipReason,
  type PrePrReviewFix,
  stopReasonText,
} from "@/server/domain/pre-pr-review-fix";
import type {
  FindingLabel,
  ReviewFinding,
  ReviewReport,
} from "@/server/domain/pull-request-review";

const HEAD = "b".repeat(40);
const FIXED = "e".repeat(40);
const NOW = new Date("2026-12-20T09:00:00.000Z");

function finding(
  label: FindingLabel,
  overrides: Partial<ReviewFinding> = {},
): ReviewFinding {
  return {
    path: "src/a.ts",
    line: 12,
    label,
    depth: null,
    aspect: null,
    title: "Missing check",
    body: "",
    checked: [],
    ...overrides,
  };
}

function reportOf(findings: readonly ReviewFinding[]): ReviewReport {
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
  };
}

function finished(
  findings: readonly PrePrFindingDecision[],
  reason: FinishedPrePrReviewFix["reason"] = null,
): FinishedPrePrReviewFix {
  return {
    runId: "run-1",
    headSha: HEAD,
    createdAt: NOW,
    state: "finished",
    findings,
    costUsd: 0.4,
    activeMs: 1000,
    ...(reason === null
      ? ({ outcome: "fixed", reason: null, fixedHeadSha: FIXED } as const)
      : ({ outcome: "not_fixed", reason, fixedHeadSha: null } as const)),
  };
}

const draft = (
  index: number,
  status: PrePrFindingDraft["status"],
  reply = "r",
): PrePrFindingDraft => ({ finding: index, status, reply });

describe("prePrFixSkipReason", () => {
  const { leastUsd, capMs, reserveUsd, reserveMs } = PRE_PR_FIX_LIMITS;

  test("starts when the budget and the time cover the least and the reserve", () => {
    expect(
      prePrFixSkipReason(
        {
          budgetUsd: leastUsd + reserveUsd,
          timeMs: capMs + reserveMs,
        },
        PRE_PR_FIX_LIMITS,
      ),
    ).toBeUndefined();
  });

  test("skips when the budget is short of the least and the reserve", () => {
    expect(
      prePrFixSkipReason(
        {
          budgetUsd: leastUsd + reserveUsd - 0.01,
          timeMs: capMs + reserveMs,
        },
        PRE_PR_FIX_LIMITS,
      ),
    ).toBe("budget_short");
  });

  test("skips when the time is short of the cap and the reserve", () => {
    expect(
      prePrFixSkipReason(
        {
          budgetUsd: leastUsd + reserveUsd,
          timeMs: capMs + reserveMs - 1,
        },
        PRE_PR_FIX_LIMITS,
      ),
    ).toBe("time_short");
  });

  test("names the budget first when both are short", () => {
    expect(
      prePrFixSkipReason({ budgetUsd: 0, timeMs: 0 }, PRE_PR_FIX_LIMITS),
    ).toBe("budget_short");
  });
});

describe("prePrFixCap", () => {
  const { capUsd, capMs, leastUsd, reserveUsd } = PRE_PR_FIX_LIMITS;
  const NONE = { costUsd: 0, activeMs: 0 };
  const PLENTY = { budgetUsd: 100, timeMs: 1000 * 60_000 };

  test("gives the cap when the run has plenty left", () => {
    expect(prePrFixCap(PRE_PR_FIX_LIMITS, NONE, PLENTY)).toEqual({
      budgetUsd: capUsd,
      timeMs: capMs,
    });
  });

  test("keeps the reserve when the run cannot pay the cap", () => {
    expect(
      prePrFixCap(PRE_PR_FIX_LIMITS, NONE, {
        ...PLENTY,
        budgetUsd: leastUsd + reserveUsd + 0.5,
      }),
    ).toEqual({
      budgetUsd: leastUsd + 0.5,
      timeMs: capMs,
      runBound: ["budget"],
    });
  });

  test("takes off what the fixes of the run already spent", () => {
    expect(
      prePrFixCap(
        { capUsd: 6, capMs: 10 * 60_000 },
        { costUsd: 3, activeMs: 4 * 60_000 },
        { budgetUsd: 5, timeMs: 1000 * 60_000 },
      ),
    ).toEqual({ budgetUsd: 3, timeMs: 6 * 60_000 });
  });

  test("leaves nothing when the cap is used up", () => {
    expect(
      prePrFixCap(
        PRE_PR_FIX_LIMITS,
        { costUsd: capUsd, activeMs: capMs },
        PLENTY,
      ),
    ).toEqual({ budgetUsd: 0, timeMs: 0 });
  });
});

describe("decisionsOf", () => {
  const drafts = [
    draft(1, "fixed", "Added the check"),
    draft(2, "declined", "Out of scope"),
    draft(3, "answered", "Yes, on purpose"),
  ];

  test("follows the answers when the commit is kept", () => {
    expect(decisionsOf(3, drafts, null)).toEqual([
      { status: "fixed", reply: "Added the check" },
      { status: "declined", reply: "Out of scope" },
      { status: "answered", reply: "Yes, on purpose" },
    ]);
  });

  test("turns a claimed fix into unfixed when no commit is kept", () => {
    expect(decisionsOf(3, drafts, "verification_failed")[0]).toEqual({
      status: "unfixed",
    });
  });

  test("keeps a declined finding when no commit is kept", () => {
    expect(decisionsOf(3, drafts, "verification_failed")[1]).toEqual({
      status: "declined",
      reply: "Out of scope",
    });
  });

  test("keeps an answered question when no commit is kept", () => {
    expect(decisionsOf(3, drafts, "verification_failed")[2]).toEqual({
      status: "answered",
      reply: "Yes, on purpose",
    });
  });

  test("marks every finding unfixed when there are no answers", () => {
    expect(decisionsOf(2, undefined, "budget_short")).toEqual([
      { status: "unfixed" },
      { status: "unfixed" },
    ]);
  });
});

describe("fixCountsOf", () => {
  test("counts a declined and an unfixed finding as not fixed", () => {
    expect(
      fixCountsOf([
        { status: "fixed", reply: "a" },
        { status: "declined", reply: "b" },
        { status: "unfixed" },
        { status: "answered", reply: "c" },
      ]),
    ).toEqual({ fixed: 1, unfixed: 2, answered: 1 });
  });
});

describe("hasFixedHead", () => {
  const fixes: readonly PrePrReviewFix[] = [
    finished([{ status: "fixed", reply: "r" }]),
    {
      runId: "run-1",
      headSha: "f".repeat(40),
      createdAt: NOW,
      state: "started",
    },
  ];

  test("is true for the head that a finished fix kept", () => {
    expect(hasFixedHead(fixes, FIXED)).toBe(true);
  });

  test("is false for the head that was reviewed", () => {
    expect(hasFixedHead(fixes, HEAD)).toBe(false);
  });

  test("is false for a fix that has not finished", () => {
    expect(hasFixedHead(fixes, "f".repeat(40))).toBe(false);
  });
});

describe("hasUnfixedMust", () => {
  const report = reportOf([finding("must"), finding("imo"), finding("q")]);

  test("is true for a must finding that was declined", () => {
    expect(
      hasUnfixedMust(
        report,
        finished([
          { status: "declined", reply: "r" },
          { status: "fixed", reply: "r" },
          { status: "answered", reply: "r" },
        ]),
      ),
    ).toBe(true);
  });

  test("is true for a must finding that could not be fixed", () => {
    expect(
      hasUnfixedMust(
        report,
        finished(
          [
            { status: "unfixed" },
            { status: "fixed", reply: "r" },
            { status: "answered", reply: "r" },
          ],
          "verification_failed",
        ),
      ),
    ).toBe(true);
  });

  test("is false when the must finding was fixed", () => {
    expect(
      hasUnfixedMust(
        report,
        finished([
          { status: "fixed", reply: "r" },
          { status: "declined", reply: "r" },
          { status: "answered", reply: "r" },
        ]),
      ),
    ).toBe(false);
  });

  test("is false for a nits finding that was declined", () => {
    expect(
      hasUnfixedMust(
        reportOf([finding("nits")]),
        finished([{ status: "declined", reply: "r" }]),
      ),
    ).toBe(false);
  });
});

describe("fixSection", () => {
  test("starts with the heading", () => {
    expect(
      fixSection(
        reportOf([finding("must")]),
        finished([{ status: "fixed", reply: "r" }]),
      )[0],
    ).toBe("#### PR 前のレビューの指摘");
  });

  test("says the count of the fixed and the not fixed findings on the first line", () => {
    expect(
      fixSection(
        reportOf([finding("must"), finding("imo"), finding("nits")]),
        finished([
          { status: "fixed", reply: "r" },
          { status: "declined", reply: "r" },
          { status: "declined", reply: "r" },
        ]),
      )[1],
    ).toBe("直した1件、直していない2件");
  });

  test("tells a guess that could not be confirmed from one that was declined", () => {
    expect(
      fixSection(
        reportOf([finding("must", { depth: "guessed", aspect: null })]),
        finished([{ status: "unconfirmed", reply: "Could not start it." }]),
      ).slice(1),
    ).toEqual([
      "直していない1件",
      "- 直していない（未確認の懸念） `must`（推測） `src/a.ts:12` `Missing check` — `Could not start it.`",
    ]);
  });

  test("adds the count of the answered questions", () => {
    expect(
      fixSection(
        reportOf([finding("q")]),
        finished([{ status: "answered", reply: "r" }]),
      )[1],
    ).toBe("回答した1件");
  });

  test("writes nothing but the first line when every finding was fixed", () => {
    expect(
      fixSection(
        reportOf([finding("must")]),
        finished([{ status: "fixed", reply: "r" }]),
      ),
    ).toHaveLength(2);
  });

  test("lists the label, the place, the title and the reason of a declined finding", () => {
    const section = fixSection(
      reportOf([finding("imo", { title: "Rename it" })]),
      finished([{ status: "declined", reply: "Out of scope" }]),
    );

    expect(section[2]).toBe(
      "- 直していない `imo` `src/a.ts:12` `Rename it` — `Out of scope`",
    );
  });

  test("does not list a fixed finding", () => {
    const section = fixSection(
      reportOf([finding("must", { title: "Fixed one" }), finding("imo")]),
      finished([
        { status: "fixed", reply: "r" },
        { status: "declined", reply: "no" },
      ]),
    );

    expect(section.join("\n")).not.toContain("Fixed one");
  });

  test("lists the answer to a question", () => {
    const section = fixSection(
      reportOf([finding("q", { title: "Why?" })]),
      finished([{ status: "answered", reply: "Because" }]),
    );

    expect(section[2]).toBe("- 回答した `q` `src/a.ts:12` `Why?` — `Because`");
  });

  test("writes the reason of the whole fix for an unfixed finding", () => {
    const section = fixSection(
      reportOf([finding("must")]),
      finished([{ status: "unfixed" }], "verification_failed"),
    );

    expect(section[2]).toContain(stopReasonText("verification_failed"));
  });

  test("says the whole change for a finding without a path", () => {
    const section = fixSection(
      reportOf([finding("must", { path: null, line: null })]),
      finished([{ status: "declined", reply: "r" }]),
    );

    expect(section[2]).toContain("`変更全体`");
  });

  test("writes only the path for a finding without a line", () => {
    const section = fixSection(
      reportOf([finding("must", { line: null })]),
      finished([{ status: "declined", reply: "r" }]),
    );

    expect(section[2]).toContain("`src/a.ts`");
  });

  test("leaves out the title of a finding without a title", () => {
    const section = fixSection(
      reportOf([finding("must", { title: "" })]),
      finished([{ status: "declined", reply: "r" }]),
    );

    expect(section[2]).toBe("- 直していない `must` `src/a.ts:12` — `r`");
  });

  test("writes the unreadable record as the reason of an unfixed finding of a fix without a reason", () => {
    const section = fixSection(
      reportOf([finding("must")]),
      finished([{ status: "unfixed" }]),
    );

    expect(section[2]).toContain(stopReasonText("unreadable_record"));
  });

  test("lists a must finding before a nits finding", () => {
    const section = fixSection(
      reportOf([finding("nits", { title: "Small" }), finding("must")]),
      finished([
        { status: "declined", reply: "r" },
        { status: "declined", reply: "r" },
      ]),
    );

    expect(section[2]?.split("\n")[0]).toContain("`must`");
  });

  test("puts the text of the agent in a code span with the angle brackets made wide", () => {
    const section = fixSection(
      reportOf([finding("must")]),
      finished([{ status: "declined", reply: "</details> @team fixes #1" }]),
    );

    expect(section[2]).toContain("`＜/details＞ @team fixes #1`");
  });

  test("hides a reason that has nothing but invisible characters", () => {
    const section = fixSection(
      reportOf([finding("must")]),
      finished([{ status: "declined", reply: "\u202e\u200b" }]),
    );

    expect(section[2]).toContain("表示できない文");
  });

  test("keeps a reason on one line", () => {
    const section = fixSection(
      reportOf([finding("must")]),
      finished([{ status: "declined", reply: "a\n\nb" }]),
    );

    expect(section[2]).toContain("`a b`");
  });

  test("cuts a long reason", () => {
    const section = fixSection(
      reportOf([finding("must")]),
      finished([{ status: "declined", reply: "x".repeat(500) }]),
    );

    expect(section[2]).toContain(`${"x".repeat(200)}…`);
  });

  test("lists at most ten findings and counts the rest", () => {
    const findings = Array.from({ length: 12 }, () => finding("imo"));
    const section = fixSection(
      reportOf(findings),
      finished(
        findings.map(() => ({ status: "declined", reply: "r" }) as const),
      ),
    );

    expect(section[2]?.split("\n").at(-1)).toBe("- ほか2件");
  });

  test("stops listing at the total length and counts the rest", () => {
    const findings = Array.from({ length: 10 }, () =>
      finding("imo", { title: "t".repeat(100) }),
    );
    const section = fixSection(
      reportOf(findings),
      finished(
        findings.map(
          () => ({ status: "declined", reply: "r".repeat(200) }) as const,
        ),
      ),
    );

    expect(section[2]?.split("\n").at(-1)).toMatch(/^- ほか\d+件$/);
  });
});

describe("fixSectionWithheld", () => {
  test("keeps the heading and the counts", () => {
    expect(
      fixSectionWithheld(
        finished([
          { status: "fixed", reply: "r" },
          { status: "declined", reply: "r" },
        ]),
      ).slice(0, 2),
    ).toEqual(["#### PR 前のレビューの指摘", "直した1件、直していない1件"]);
  });

  test("says that the text was left out", () => {
    expect(
      fixSectionWithheld(finished([{ status: "declined", reply: "r" }]))[2],
    ).toBe("秘密の値の走査を通らなかったため、中身を省いた");
  });

  test("writes nothing else", () => {
    expect(
      fixSectionWithheld(finished([{ status: "declined", reply: "SECRET" }])),
    ).toHaveLength(3);
  });

  test("writes nothing of the text of the agent", () => {
    expect(
      fixSectionWithheld(
        finished([{ status: "declined", reply: "SECRET" }]),
      ).join("\n"),
    ).not.toContain("SECRET");
  });

  test("writes nothing for a fix without findings", () => {
    expect(fixSectionWithheld(finished([]))).toEqual([]);
  });
});

describe("the counts of a fix of one finding or more", () => {
  const COUNT = 3;

  test.each([null, ...PRE_PR_FIX_STOP_REASONS])(
    "never leave every count at 0 when the stop is %s",
    (stopped) => {
      const counts = fixCountsOf(decisionsOf(COUNT, undefined, stopped));

      expect(counts.fixed + counts.unfixed + counts.answered).toBe(COUNT);
    },
  );

  test("never say a count of 0 on the first line of the section", () => {
    const section = fixSection(
      reportOf([finding("must"), finding("q")]),
      finished([
        { status: "fixed", reply: "r" },
        { status: "answered", reply: "r" },
      ]),
    );

    expect(section[1]).not.toContain("0件");
  });

  test("writes no section for a fix without findings", () => {
    expect(fixSection(reportOf([finding("must")]), finished([]))).toEqual([]);
  });
});

describe("findings resolved by a later fix", () => {
  const COMMIT = "c".repeat(40);
  const report = reportOf([finding("must"), finding("imo"), finding("q")]);
  const fix = finished([
    { status: "declined", reply: "Out of scope" },
    { status: "declined", reply: "Later" },
    { status: "answered", reply: "Yes" },
  ]);

  test("lists the declined and the unfixed findings with their numbers", () => {
    expect(
      openFindingsOf(
        reportOf([finding("must"), finding("imo"), finding("nits")]),
        finished(
          [
            { status: "fixed", reply: "r" },
            { status: "unfixed" },
            { status: "declined", reply: "r" },
          ],
          "verification_failed",
        ),
      ).map(({ number }) => number),
    ).toEqual([2, 3]);
  });

  test("counts a resolved finding apart from the not fixed findings", () => {
    expect(fixSection(report, fix, [{ finding: 1, commit: COMMIT }])[1]).toBe(
      "後の修正で解けた1件、直していない1件、回答した1件",
    );
  });

  test("writes the commit that resolved the finding in place of the reason", () => {
    expect(
      fixSection(report, fix, [{ finding: 1, commit: COMMIT }])[2],
    ).toContain(
      "- 後の修正で解けた `must` `src/a.ts:12` `Missing check` — 解いたコミット: `ccccccc`",
    );
  });

  test("keeps a finding without a resolution as not fixed", () => {
    expect(
      fixSection(report, fix, [{ finding: 1, commit: COMMIT }])[2],
    ).toContain("- 直していない `imo` `src/a.ts:12` `Missing check` — `Later`");
  });

  test("ignores a resolution of a finding that was not left unfixed", () => {
    expect(fixSection(report, fix, [{ finding: 3, commit: COMMIT }])).toEqual(
      fixSection(report, fix),
    );
  });

  test("does not mark the heading for a resolved must finding", () => {
    expect(hasUnfixedMust(report, fix, [{ finding: 1, commit: COMMIT }])).toBe(
      false,
    );
  });

  test("counts a resolved finding in the section without the text", () => {
    expect(fixSectionWithheld(fix, [{ finding: 2, commit: COMMIT }])[1]).toBe(
      "後の修正で解けた1件、直していない1件、回答した1件",
    );
  });
});
