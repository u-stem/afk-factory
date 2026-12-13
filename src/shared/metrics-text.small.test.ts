import { describe, expect, test } from "bun:test";

import {
  closeReasonRowLabel,
  METRIC_LABELS,
  METRIC_NONE_TEXT,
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
