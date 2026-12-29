import { describe, expect, test } from "bun:test";

import { PRE_PR_REVIEW_REASONS } from "@/server/domain/pre-pr-review";
import {
  prePrFindingFixes,
  prePrFixCountText,
  prePrReviewLine,
  prePrReviewResultText,
  prePrReviewResultWithNote,
  type PrePrReviewView,
} from "@/shared/pre-pr-review-text";

type Finding = NonNullable<PrePrReviewView["report"]>["findings"][number];

function finding(label: Finding["label"]): Finding {
  return {
    path: null,
    line: null,
    label,
    depth: null,
    aspect: null,
    title: "t",
    body: "b",
    checked: [],
  };
}

function reviewed(
  findings: readonly Finding[],
  truncated = false,
): PrePrReviewView {
  return {
    headSha: "a".repeat(40),
    outcome: "reviewed",
    reason: null,
    report: {
      outcome: "reviewed",
      stopReason: null,
      summary: "s",
      findings: [...findings],
      unverified: [],
      checked: [],
      ciFailed: false,
      aspects: null,
      headSha: "a".repeat(40),
      mode: "read_only",
      executed: false,
      ranPrCode: null,
      previous: null,
      unstructured: false,
      truncated,
    },
    costUsd: 0.5,
    activeMs: 1000,
    forcedReason: null,
    createdAt: "2026-12-04T09:10:00.000Z",
    fix: null,
  };
}

describe("prePrReviewResultText", () => {
  test("says how many findings there are and how many of them must be fixed", () => {
    expect(
      prePrReviewResultText(reviewed([finding("must"), finding("nits")])),
    ).toBe("指摘2件（MUST 1）");
  });

  test("leaves out the count of the must findings when there are none", () => {
    expect(
      prePrReviewResultText(reviewed([finding("imo"), finding("q")])),
    ).toBe("指摘2件");
  });

  test("says no findings when the report has none", () => {
    expect(prePrReviewResultText(reviewed([]))).toBe("指摘なし");
  });

  test("says that there are at least that many findings when the report was cut", () => {
    expect(prePrReviewResultText(reviewed([finding("must")], true))).toBe(
      "指摘1件以上（MUST 1）",
    );
  });

  test("does not say no findings for a cut report without findings", () => {
    expect(prePrReviewResultText(reviewed([], true))).toBe("指摘0件以上");
  });

  test("says failed with the reason", () => {
    expect(
      prePrReviewResultText({
        ...reviewed([]),
        outcome: "failed",
        reason: "no_report",
        report: null,
      }),
    ).toBe("失敗（決まった形の報告が得られなかったため）");
  });

  test("says skipped with the reason", () => {
    expect(
      prePrReviewResultText({
        ...reviewed([]),
        outcome: "skipped",
        reason: "empty_diff",
        report: null,
      }),
    ).toBe("見送り（変更がなかったため）");
  });

  test("says failed without a reason when the record has none", () => {
    expect(
      prePrReviewResultText({
        ...reviewed([]),
        outcome: "failed",
        reason: null,
        report: null,
      }),
    ).toBe("失敗");
  });
});

describe("prePrReviewResultWithNote", () => {
  test("is the result alone for a review that the setting asked for", () => {
    expect(prePrReviewResultWithNote(reviewed([finding("must")]))).toBe(
      "指摘1件（MUST 1）",
    );
  });

  test("adds the note after the result for a review that the risk asked for", () => {
    expect(
      prePrReviewResultWithNote({
        ...reviewed([finding("must")]),
        forcedReason: "caution",
      }),
    ).toBe("指摘1件（MUST 1） · 注意が必要な変更を含むため対象（設定は無効）");
  });
});

describe("prePrReviewResultWithNote for the requirements", () => {
  test("adds the note after the result for a review that the criteria asked for", () => {
    expect(
      prePrReviewResultWithNote({
        ...reviewed([finding("must")]),
        forcedReason: "requirements",
      }),
    ).toBe("指摘1件（MUST 1） · 受け入れ条件があるため対象（設定は無効）");
  });

  test("adds the reason to a review that the size forced", () => {
    expect(
      prePrReviewResultWithNote({
        ...reviewed([finding("must")]),
        forcedReason: "size",
      }),
    ).toBe("指摘1件（MUST 1） · 変更が大きいため対象（設定は無効）");
  });
});

describe("prePrReviewLine", () => {
  test("puts the name of the review before the result", () => {
    expect(prePrReviewLine(reviewed([finding("must")]))).toBe(
      "PR 前のレビュー: 指摘1件（MUST 1）",
    );
  });

  test("says after the result that the risk made the change a target although the setting was off", () => {
    expect(prePrReviewLine({ ...reviewed([]), forcedReason: "caution" })).toBe(
      "PR 前のレビュー: 指摘なし · 注意が必要な変更を含むため対象（設定は無効）",
    );
  });
});

describe("the sentence of a reason", () => {
  test.each(PRE_PR_REVIEW_REASONS)(
    "ends the result of a failed record with the reason %s as a sentence",
    (reason) => {
      expect(
        prePrReviewResultText({
          ...reviewed([]),
          outcome: "failed",
          reason,
          report: null,
        }),
      ).toMatch(/ため）$/);
    },
  );
});

type Fix = NonNullable<PrePrReviewView["fix"]>;

function fixOf(findings: Fix["findings"], reason: Fix["reason"] = null): Fix {
  return {
    outcome:
      reason === null && findings.some((one) => one.status === "fixed")
        ? "fixed"
        : "not_fixed",
    reason,
    fixedHeadSha: null,
    findings,
    costUsd: 0.4,
    activeMs: 1000,
  };
}

describe("prePrFixCountText", () => {
  test("says nothing for a record without a fix", () => {
    expect(prePrFixCountText(null)).toBeNull();
  });

  test("says the count of the fixed and of the findings that were not fixed", () => {
    expect(
      prePrFixCountText(
        fixOf([
          { status: "fixed", reply: "a" },
          { status: "fixed", reply: "b" },
          { status: "declined", reply: "c" },
        ]),
      ),
    ).toBe("直した2件、直していない1件");
  });

  test("counts a finding that could not be fixed as not fixed", () => {
    expect(
      prePrFixCountText(
        fixOf([{ status: "unfixed", reply: null }], "verification_failed"),
      ),
    ).toBe("直していない1件");
  });

  test("adds the count of the answered questions", () => {
    expect(
      prePrFixCountText(
        fixOf([
          { status: "fixed", reply: "a" },
          { status: "answered", reply: "b" },
        ]),
      ),
    ).toBe("直した1件、回答した1件");
  });
});

describe("prePrFixCountText with no count", () => {
  test("is null for a fix without findings", () => {
    expect(prePrFixCountText(fixOf([]))).toBeNull();
  });

  test.each([
    ["fixed", { status: "fixed", reply: "a" }],
    ["declined", { status: "declined", reply: "a" }],
    ["answered", { status: "answered", reply: "a" }],
    ["unfixed", { status: "unfixed", reply: null }],
  ] as const)("is not null for a single %s finding", (_status, finding) => {
    expect(prePrFixCountText(fixOf([finding]))).not.toBeNull();
  });

  test.each([
    { status: "fixed", reply: "a" },
    { status: "declined", reply: "a" },
    { status: "answered", reply: "a" },
    { status: "unfixed", reply: null },
  ] as const)("never says a count of 0 for a $status finding", (finding) => {
    expect(prePrFixCountText(fixOf([finding]))).not.toContain("0件");
  });
});

describe("prePrFindingFixes", () => {
  test("is empty for a record without a fix", () => {
    expect(prePrFindingFixes(null)).toEqual([]);
  });

  test("keeps the status and the reply that the agent wrote", () => {
    expect(
      prePrFindingFixes(fixOf([{ status: "declined", reply: "Out of scope" }])),
    ).toEqual([{ status: "declined", reply: "Out of scope" }]);
  });

  test("says the reason of the whole fix for a finding that could not be fixed", () => {
    expect(
      prePrFindingFixes(
        fixOf([{ status: "unfixed", reply: null }], "verification_failed"),
      ),
    ).toEqual([
      { status: "unfixed", reply: "直そうとしたが、検証が通らなかったため" },
    ]);
  });

  test("says that no reason is recorded for a finding that could not be fixed without one", () => {
    expect(
      prePrFindingFixes(fixOf([{ status: "unfixed", reply: null }])),
    ).toEqual([{ status: "unfixed", reply: "理由が記録されていないため" }]);
  });
});

describe("the line of a review that was fixed", () => {
  test("adds the count after the result", () => {
    expect(
      prePrReviewLine({
        ...reviewed([finding("must"), finding("imo")]),
        fix: fixOf([
          { status: "fixed", reply: "a" },
          { status: "declined", reply: "b" },
        ]),
      }),
    ).toBe("PR 前のレビュー: 指摘2件（MUST 1） · 直した1件、直していない1件");
  });

  test("adds the count after the note of the target", () => {
    expect(
      prePrReviewLine({
        ...reviewed([finding("must")]),
        forcedReason: "caution",
        fix: fixOf([{ status: "fixed", reply: "a" }]),
      }),
    ).toBe(
      "PR 前のレビュー: 指摘1件（MUST 1） · 注意が必要な変更を含むため対象（設定は無効） · 直した1件",
    );
  });
});
