import { describe, expect, test } from "bun:test";

import { PRE_PR_REVIEW_REASONS } from "@/server/domain/pre-pr-review";
import {
  prePrReviewLine,
  prePrReviewResultText,
  prePrReviewResultWithNote,
  type PrePrReviewView,
} from "@/shared/pre-pr-review-text";

type Finding = NonNullable<PrePrReviewView["report"]>["findings"][number];

function finding(label: Finding["label"]): Finding {
  return { path: null, line: null, label, title: "t", body: "b" };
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
      headSha: "a".repeat(40),
      mode: "read_only",
      executed: false,
      previous: null,
      unstructured: false,
      truncated,
    },
    costUsd: 0.5,
    activeMs: 1000,
    forcedReason: null,
    createdAt: "2026-12-04T09:10:00.000Z",
  };
}

describe("prePrReviewResultText", () => {
  test("says how many findings there are and how many of them must be fixed", () => {
    expect(
      prePrReviewResultText(reviewed([finding("must"), finding("nits")])),
    ).toBe("指摘 2 件（MUST 1）");
  });

  test("leaves out the count of the must findings when there are none", () => {
    expect(
      prePrReviewResultText(reviewed([finding("imo"), finding("q")])),
    ).toBe("指摘 2 件");
  });

  test("says no findings when the report has none", () => {
    expect(prePrReviewResultText(reviewed([]))).toBe("指摘なし");
  });

  test("says that there are at least that many findings when the report was cut", () => {
    expect(prePrReviewResultText(reviewed([finding("must")], true))).toBe(
      "指摘 1 件以上（MUST 1）",
    );
  });

  test("does not say no findings for a cut report without findings", () => {
    expect(prePrReviewResultText(reviewed([], true))).toBe("指摘 0 件以上");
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
      "指摘 1 件（MUST 1）",
    );
  });

  test("adds the note after the result for a review that the risk asked for", () => {
    expect(
      prePrReviewResultWithNote({
        ...reviewed([finding("must")]),
        forcedReason: "risk",
      }),
    ).toBe("指摘 1 件（MUST 1） · 危険度が高いため対象（設定は切）");
  });
});

describe("prePrReviewResultWithNote for the requirements", () => {
  test("adds the note after the result for a review that the criteria asked for", () => {
    expect(
      prePrReviewResultWithNote({
        ...reviewed([finding("must")]),
        forcedReason: "requirements",
      }),
    ).toBe("指摘 1 件（MUST 1） · 受け入れ条件があるため対象（設定は切）");
  });
});

describe("prePrReviewLine", () => {
  test("puts the name of the review before the result", () => {
    expect(prePrReviewLine(reviewed([finding("must")]))).toBe(
      "PR 前のレビュー: 指摘 1 件（MUST 1）",
    );
  });

  test("says after the result that the risk made the change a target although the setting was off", () => {
    expect(prePrReviewLine({ ...reviewed([]), forcedReason: "risk" })).toBe(
      "PR 前のレビュー: 指摘なし · 危険度が高いため対象（設定は切）",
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
