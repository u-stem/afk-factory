import { describe, expect, test } from "bun:test";

import {
  AUTO_REVIEW_REASONS,
  autoReviewReasonLabel,
  autoReviewReasons,
  isAutoReviewReason,
} from "@/server/domain/auto-review";
import type { ChangeSummary } from "@/server/domain/change-summary";
import type { RiskAssessment } from "@/server/domain/risk-tier";

function summary(added: number, deleted = 0): ChangeSummary {
  return {
    fileCount: 1,
    addedLines: added,
    deletedLines: deleted,
    binaryFileCount: 0,
    productionLines: null,
    flags: [],
  };
}

const LOW: RiskAssessment = { tier: "low", reasons: [] };
const MEDIUM: RiskAssessment = { tier: "medium", reasons: ["test_changed"] };
const HIGH: RiskAssessment = { tier: "high", reasons: ["dependencies"] };

describe("autoReviewReasons", () => {
  test("asks for the review of a high risk", () => {
    expect(autoReviewReasons(HIGH, summary(1))).toEqual(["high_risk"]);
  });

  test("asks for the review of 200 changed lines, counting the deleted lines too", () => {
    expect(autoReviewReasons(LOW, summary(150, 50))).toEqual(["many_lines"]);
  });

  test("asks for the review of 500 lines or more", () => {
    expect(autoReviewReasons(LOW, summary(500))).toEqual(["many_lines"]);
  });

  test("lists both reasons in the order of the keys", () => {
    expect(autoReviewReasons(HIGH, summary(300))).toEqual([
      "high_risk",
      "many_lines",
    ]);
  });

  test("does not ask for the review of a medium risk under 200 lines", () => {
    expect(autoReviewReasons(MEDIUM, summary(199))).toEqual([]);
  });
});

describe("isAutoReviewReason", () => {
  test("accepts every key and refuses other words", () => {
    expect(AUTO_REVIEW_REASONS.every(isAutoReviewReason)).toBe(true);
    expect(isAutoReviewReason("large_change")).toBe(false);
  });
});

describe("autoReviewReasonLabel", () => {
  test("names each reason", () => {
    expect(AUTO_REVIEW_REASONS.map(autoReviewReasonLabel)).toEqual([
      "危険度が高",
      "200行以上",
    ]);
  });
});
