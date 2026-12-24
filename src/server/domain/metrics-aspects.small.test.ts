import { describe, expect, test } from "bun:test";

import {
  type AspectInput,
  type AspectReading,
  computeAspectMetrics,
} from "@/server/domain/metrics-aspects";

const NOTHING: AspectInput = {
  reviews: [],
  prePrReviews: [],
  dropped: [],
  audits: [],
};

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
      ...NOTHING,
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
      computeAspectMetrics({ ...NOTHING, reviews: [READING, OLD] }).reviews
        .unrecorded,
    ).toEqual({ reviews: 1, findings: 2, must: 1 });
  });

  test("keeps the reviews before the pull request apart from those after it", () => {
    const counted = computeAspectMetrics({
      ...NOTHING,
      prePrReviews: [READING],
    });

    expect([
      counted.prePrReviews.impact.findings,
      counted.reviews.impact.findings,
    ]).toEqual([2, 0]);
  });

  test("counts the findings that the coordinators dropped, and the reviews they finished", () => {
    const { dropped } = computeAspectMetrics({
      ...NOTHING,
      dropped: [["ui", "ui", null], []],
    });

    expect(dropped).toMatchObject({
      count: 2,
      findings: { ui: 2, unrecorded: 1, impact: 0 },
    });
  });

  test("counts the audits with and without findings, telling none from no record", () => {
    const { audits } = computeAspectMetrics({
      ...NOTHING,
      audits: [["impact", "none", null], [], ["impact", null, null]],
    });

    expect(audits).toMatchObject({
      count: 3,
      findings: { impact: 2, none: 1, unrecorded: 3, ui: 0 },
    });
  });
});
