import { describe, expect, test } from "bun:test";

import {
  findingCountsOf,
  isPrePrReviewFailureReason,
  isPrePrReviewSkipReason,
  PRE_PR_REVIEW_LIMITS,
  PRE_PR_REVIEW_REASONS,
  prePrReviewSkipReason,
} from "@/server/domain/pre-pr-review";
import type { ReviewFinding } from "@/server/domain/pull-request-review";

const LEFT = { budgetUsd: 100, timeMs: 100 * 60_000 };
const ROOMY = { empty: false, left: LEFT, limit: PRE_PR_REVIEW_LIMITS };

describe("prePrReviewSkipReason", () => {
  test("does not skip when the diff has changes and the run has room", () => {
    expect(prePrReviewSkipReason(ROOMY)).toBeUndefined();
  });

  test("skips an empty diff", () => {
    expect(prePrReviewSkipReason({ ...ROOMY, empty: true })).toBe("empty_diff");
  });

  test("skips when the budget left is just under the cap and the reserve", () => {
    const { capUsd, reserveUsd } = PRE_PR_REVIEW_LIMITS;

    expect(
      prePrReviewSkipReason({
        ...ROOMY,
        left: { ...LEFT, budgetUsd: capUsd + reserveUsd - 0.01 },
      }),
    ).toBe("budget_short");
  });

  test("runs when the budget left equals the cap and the reserve", () => {
    const { capUsd, reserveUsd } = PRE_PR_REVIEW_LIMITS;

    expect(
      prePrReviewSkipReason({
        ...ROOMY,
        left: { ...LEFT, budgetUsd: capUsd + reserveUsd },
      }),
    ).toBeUndefined();
  });

  test("skips when the time left is just under the cap and the reserve", () => {
    const { capMs, reserveMs } = PRE_PR_REVIEW_LIMITS;

    expect(
      prePrReviewSkipReason({
        ...ROOMY,
        left: { ...LEFT, timeMs: capMs + reserveMs - 1 },
      }),
    ).toBe("time_short");
  });

  test("runs when the time left equals the cap and the reserve", () => {
    const { capMs, reserveMs } = PRE_PR_REVIEW_LIMITS;

    expect(
      prePrReviewSkipReason({
        ...ROOMY,
        left: { ...LEFT, timeMs: capMs + reserveMs },
      }),
    ).toBeUndefined();
  });

  test("asks for no more when the cap is raised", () => {
    const { capUsd, capMs, reserveUsd, reserveMs } = PRE_PR_REVIEW_LIMITS;

    expect(
      prePrReviewSkipReason({
        empty: false,
        left: { budgetUsd: capUsd + reserveUsd, timeMs: capMs + reserveMs },
        limit: { capUsd: 50, capMs: 100 * 60_000 },
      }),
    ).toBeUndefined();
  });

  test("names the empty diff before a short budget", () => {
    expect(
      prePrReviewSkipReason({
        ...ROOMY,
        empty: true,
        left: { budgetUsd: 0, timeMs: 0 },
      }),
    ).toBe("empty_diff");
  });

  test("names the short budget before the short time", () => {
    expect(
      prePrReviewSkipReason({
        ...ROOMY,
        empty: false,
        left: { budgetUsd: 0, timeMs: 0 },
      }),
    ).toBe("budget_short");
  });
});

describe("PRE_PR_REVIEW_LIMITS", () => {
  test("gives the review 2 dollars, 10 minutes, and keeps 0.5 dollars and 5 minutes", () => {
    expect(PRE_PR_REVIEW_LIMITS).toEqual({
      capUsd: 2,
      capMs: 600_000,
      reserveUsd: 0.5,
      reserveMs: 300_000,
    });
  });
});

describe("the reason guards", () => {
  test("accepts a skip reason as a skip reason", () => {
    expect(isPrePrReviewSkipReason("empty_diff")).toBe(true);
  });

  test("refuses a failure reason as a skip reason", () => {
    expect(isPrePrReviewSkipReason("agent_error")).toBe(false);
  });

  test("accepts a failure reason as a failure reason", () => {
    expect(isPrePrReviewFailureReason("agent_error")).toBe(true);
  });

  test("refuses a skip reason as a failure reason", () => {
    expect(isPrePrReviewFailureReason("empty_diff")).toBe(false);
  });
});

function finding(label: ReviewFinding["label"]): ReviewFinding {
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

describe("findingCountsOf", () => {
  test("counts the findings by label", () => {
    expect(
      findingCountsOf({
        findings: [
          finding("must"),
          finding("nits"),
          finding("must"),
          finding("q"),
        ],
      }),
    ).toEqual({ must: 2, nits: 1, imo: 0, q: 1 });
  });

  test("counts nothing for a report without findings", () => {
    expect(findingCountsOf({ findings: [] })).toEqual({
      must: 0,
      nits: 0,
      imo: 0,
      q: 0,
    });
  });
});

describe("PRE_PR_REVIEW_REASONS", () => {
  test("holds the skip reasons and the failure reasons together", () => {
    expect(
      PRE_PR_REVIEW_REASONS.every(
        (reason) =>
          isPrePrReviewSkipReason(reason) || isPrePrReviewFailureReason(reason),
      ),
    ).toBe(true);
  });
});
