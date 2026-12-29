import { describe, expect, test } from "bun:test";

import type {
  AuditFindingAspect,
  AuditPreventableStage,
} from "@/server/domain/audit-attribution";
import {
  type AspectInput,
  type AspectReading,
  type AuditReading,
  computeAspectMetrics,
} from "@/server/domain/metrics-aspects";
import { REVIEW_ASPECTS } from "@/server/domain/review-aspect";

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

// 監査1件。指摘は、観点と「防げた段」の組で渡す。段を省くと「実装」である。
function audit(
  findings: readonly (
    | AuditFindingAspect
    | null
    | readonly [AuditFindingAspect, AuditPreventableStage | null]
  )[],
  reviews: AuditReading["reviews"] = [],
  picked: AuditReading["picked"] = [],
): AuditReading {
  return {
    findings: findings.map((one) =>
      typeof one === "string" || one === null
        ? { aspect: one, stage: "実装" }
        : { aspect: one[0], stage: one[1] },
    ),
    reviews,
    picked,
  };
}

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
      audits: [
        audit(["impact", "none", null]),
        audit([]),
        audit(["impact", null, null]),
      ],
    });

    expect(audits).toMatchObject({
      count: 3,
      findings: { impact: 2, none: 1, unrecorded: 3, ui: 0 },
    });
  });
});

describe("the coverage of the audits", () => {
  const coverageOf = (...audits: readonly AuditReading[]) =>
    computeAspectMetrics({ ...NOTHING, audits }).audits.coverage;

  test("puts a finding under asked when any review read for its aspect", () => {
    const { ui } = coverageOf(audit(["ui"], [["impact"], ["impact", "ui"]]));

    expect(ui).toEqual({
      asked: { pullRequests: 1, findings: 1, missed: 0 },
      notAsked: { pullRequests: 0, findings: 0 },
      unknown: { pullRequests: 0, findings: 0 },
    });
  });

  test("puts a finding under not asked when every review is recorded and none read for its aspect", () => {
    const { ui } = coverageOf(audit(["ui"], [["impact"], ["impact"]]));

    expect(ui).toEqual({
      asked: { pullRequests: 0, findings: 0, missed: 0 },
      notAsked: { pullRequests: 1, findings: 1 },
      unknown: { pullRequests: 0, findings: 0 },
    });
  });

  test.each<[string, AuditReading["reviews"]]>([
    ["a review has no record and the others did not read", [["impact"], null]],
    ["there is no review", []],
  ])("puts a finding under unknown when %s", (_case, reviews) => {
    expect(coverageOf(audit(["ui"], reviews)).ui).toEqual({
      asked: { pullRequests: 0, findings: 0, missed: 0 },
      notAsked: { pullRequests: 0, findings: 0 },
      unknown: { pullRequests: 1, findings: 1 },
    });
  });

  // 観点は正しく選ばれていて、読み手が終えられなかっただけなので、選び方の漏れに数えない。
  test("puts a finding under unknown when its aspect was picked and no review read it to the end", () => {
    expect(
      coverageOf(audit(["ui"], [["impact"]], ["impact", "ui"])).ui,
    ).toEqual({
      asked: { pullRequests: 0, findings: 0, missed: 0 },
      notAsked: { pullRequests: 0, findings: 0 },
      unknown: { pullRequests: 1, findings: 1 },
    });
  });

  test("puts a finding under asked when a later review read the aspect that was left unread", () => {
    expect(
      coverageOf(audit(["ui"], [["impact"], ["ui"]], ["impact", "ui"])).ui.asked
        .findings,
    ).toBe(1);
  });

  test("puts a finding under asked though another review has no record", () => {
    expect(coverageOf(audit(["ui"], [null, ["ui"]])).ui.asked.findings).toBe(1);
  });

  test("counts as missed only the findings that the review could have prevented", () => {
    const { ui } = coverageOf(
      audit(
        [
          ["ui", "レビュー"],
          ["ui", "修正の実行"],
          ["ui", null],
        ],
        [["ui"]],
      ),
    );

    expect(ui.asked).toEqual({ pullRequests: 1, findings: 3, missed: 1 });
  });

  test("counts the pull requests of the audits without findings too", () => {
    const { ui } = coverageOf(
      audit([], [["ui"]]),
      audit([], [["impact"]]),
      audit([]),
    );

    expect([
      ui.asked.pullRequests,
      ui.notAsked.pullRequests,
      ui.unknown.pullRequests,
    ]).toEqual([1, 1, 1]);
  });

  test("adds up to the findings of the audits for every aspect", () => {
    const all = [...REVIEW_ASPECTS, "none", null] as const;
    const { audits } = computeAspectMetrics({
      ...NOTHING,
      audits: [
        audit(all, [["impact", "ui"]]),
        audit(all, [null]),
        audit(["ui", "ui"], [["ui"], null]),
      ],
    });

    expect(
      REVIEW_ASPECTS.map((aspect) => {
        const { asked, notAsked, unknown } = audits.coverage[aspect];
        return asked.findings + notAsked.findings + unknown.findings;
      }),
    ).toEqual(REVIEW_ASPECTS.map((aspect) => audits.findings[aspect]));
  });
});
