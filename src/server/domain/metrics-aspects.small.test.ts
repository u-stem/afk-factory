import { describe, expect, test } from "bun:test";

import {
  type AspectReading,
  computeAspectMetrics,
  EMPTY_ASPECT_INPUT,
} from "@/server/domain/metrics-aspects";

const READING: AspectReading = {
  aspects: ["acceptance", "impact", "ui"],
  findings: [
    { aspect: "impact", label: "must" },
    { aspect: "impact", label: "nits" },
    { aspect: null, label: "must" },
  ],
};

// 観点を記録する前のレビュー。
const OLD: AspectReading = {
  aspects: null,
  findings: [{ aspect: null, label: "imo" }],
};

describe("computeAspectMetrics", () => {
  test("counts the reviews that read for an aspect, its findings and its musts", () => {
    const { reviews } = computeAspectMetrics({
      ...EMPTY_ASPECT_INPUT,
      reviews: [READING, READING, OLD],
    });

    expect([reviews.impact, reviews.ui, reviews.security]).toEqual([
      { reviews: 2, findings: 4, must: 2 },
      { reviews: 2, findings: 0, must: 0 },
      { reviews: 0, findings: 0, must: 0 },
    ]);
  });

  test("puts the old reviews and the findings without an aspect under unrecorded", () => {
    expect(
      computeAspectMetrics({ ...EMPTY_ASPECT_INPUT, reviews: [READING, OLD] })
        .reviews.unrecorded,
    ).toEqual({ reviews: 1, findings: 2, must: 1 });
  });

  test("keeps the reviews before the pull request apart from those after it", () => {
    const counted = computeAspectMetrics({
      ...EMPTY_ASPECT_INPUT,
      prePrReviews: [READING],
    });

    expect([
      counted.prePrReviews.impact.findings,
      counted.reviews.impact.findings,
    ]).toEqual([2, 0]);
  });

  test("counts the findings of the audits, telling none from no record", () => {
    expect(
      computeAspectMetrics({
        ...EMPTY_ASPECT_INPUT,
        auditFindings: ["impact", "none", null, "impact", null, null],
      }).auditFindings,
    ).toMatchObject({ impact: 2, none: 1, unrecorded: 3, ui: 0 });
  });
});
