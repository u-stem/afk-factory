import { describe, expect, test } from "bun:test";

import {
  AUTO_REVIEW_REASONS,
  autoReviewReasonLabel,
  autoReviewReasons,
  isAutoReviewReason,
} from "@/server/domain/auto-review";
import type { ChangeSummary } from "@/server/domain/change-summary";

// 本体のコードの行は、合計の行より少なく渡せる。残りは、テストや道具が書くファイルの行に当たる。
function summary(
  productionLines: number | null,
  total = 0,
  flags: ChangeSummary["flags"] = [],
): ChangeSummary {
  return {
    fileCount: 1,
    addedLines: total,
    deletedLines: 0,
    binaryFileCount: 0,
    productionLines,
    flags,
  };
}

const CAUTION: ChangeSummary["flags"] = [{ kind: "dependencies", count: 1 }];

describe("autoReviewReasons", () => {
  test("asks for the review of a change that needs caution", () => {
    expect(autoReviewReasons(summary(1, 0, CAUTION))).toEqual(["caution"]);
  });

  test("asks for the review of 300 lines of product code", () => {
    expect(autoReviewReasons(summary(300))).toEqual(["many_lines"]);
  });

  test("lists both reasons in the order of the keys", () => {
    expect(autoReviewReasons(summary(300, 0, CAUTION))).toEqual([
      "caution",
      "many_lines",
    ]);
  });

  test("does not ask for the review of fewer lines without a caution", () => {
    expect(autoReviewReasons(summary(299))).toEqual([]);
  });

  test("does not count the lines that are not product code", () => {
    expect(autoReviewReasons(summary(10, 5000))).toEqual([]);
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
      "注意が必要な変更",
      "大きい変更",
    ]);
  });
});
