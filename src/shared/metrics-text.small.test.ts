import { describe, expect, test } from "bun:test";

import {
  closeReasonRowLabel,
  METRIC_LABELS,
  METRIC_NONE_TEXT,
  REVIEW_METRIC_LABELS,
  reviewFindingRowLabel,
  reviewWithMustLabel,
} from "@/shared/metrics-text";

describe("METRIC_LABELS", () => {
  test("gives every number its own label", () => {
    const labels = Object.values(METRIC_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("METRIC_NONE_TEXT", () => {
  test("is the dash used for numbers that cannot be given", () => {
    expect(METRIC_NONE_TEXT).toBe("—");
  });
});

describe("closeReasonRowLabel", () => {
  test("puts the reason after the name of the close reasons", () => {
    expect(closeReasonRowLabel("方針違い")).toBe("閉じた理由: 方針違い");
  });
});

describe("REVIEW_METRIC_LABELS", () => {
  test("gives every number its own label", () => {
    const labels = Object.values(REVIEW_METRIC_LABELS);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe("reviewFindingRowLabel", () => {
  test("puts the mark before the word for findings", () => {
    expect(reviewFindingRowLabel("nits")).toBe("NITS の指摘");
  });
});

describe("reviewWithMustLabel", () => {
  test("names the ratio of the reviews that have a must finding", () => {
    expect(reviewWithMustLabel()).toBe("MUST のあるレビューの割合");
  });
});
