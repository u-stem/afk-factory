import { describe, expect, test } from "bun:test";

import {
  AUTO_REVIEW_REASONS,
  autoReviewReasonLabel,
  autoReviewReasons,
  isAutoReviewReason,
} from "@/server/domain/auto-review";
import type { ChangeSummary } from "@/server/domain/change-summary";
import type { RiskAssessment } from "@/server/domain/risk-tier";

// 本体のコードの行は、合計の行より少なく渡せる。残りは、テストや道具が書くファイルの行に当たる。
function summary(productionLines: number | null, total = 0): ChangeSummary {
  return {
    fileCount: 1,
    addedLines: total,
    deletedLines: 0,
    binaryFileCount: 0,
    productionLines,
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

  test("asks for the review of 300 lines of product code", () => {
    expect(autoReviewReasons(LOW, summary(300))).toEqual(["many_lines"]);
  });

  test("lists both reasons in the order of the keys", () => {
    expect(autoReviewReasons(HIGH, summary(300))).toEqual([
      "high_risk",
      "many_lines",
    ]);
  });

  test("does not ask for the review of a medium risk under 300 lines", () => {
    expect(autoReviewReasons(MEDIUM, summary(299))).toEqual([]);
  });

  test("does not count the lines that are not product code", () => {
    expect(autoReviewReasons(LOW, summary(10, 5000))).toEqual([]);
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
      "大きい変更",
    ]);
  });
});
