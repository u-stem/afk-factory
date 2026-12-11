import { describe, expect, test } from "bun:test";

import {
  isReviewPrompt,
  isReviewReportSchema,
  isReviewTriageSchema,
  reviewTitleOf,
} from "./fake-claude";
import { REVIEW_ITEM_TITLES, reviewOutputFor } from "./review-fixtures";

describe("isReviewPrompt", () => {
  test("takes the prompt that asks to read a pull request", () => {
    expect(isReviewPrompt("次の作業項目は、PR #31 のレビューです。読む")).toBe(
      true,
    );
  });

  test("takes the prompt that asks to run the code", () => {
    expect(
      isReviewPrompt("コードを動かして、読んで見つけた点を確かめてください。"),
    ).toBe(true);
  });

  test("leaves the prompt of an implementation", () => {
    expect(isReviewPrompt("次の作業項目を実装してください。")).toBe(false);
  });
});

describe("reviewTitleOf", () => {
  test("names the item of the pull request that the prompt points at", () => {
    expect(reviewTitleOf("次の作業項目は、PR #71 のレビューです。読む")).toBe(
      REVIEW_ITEM_TITLES.findings,
    );
  });

  test("has no title for a pull request that is not in the fixtures", () => {
    expect(reviewTitleOf("次の作業項目は、PR #999 のレビューです。")).toBe(
      null,
    );
  });

  test("has no title for a prompt that is not a review", () => {
    expect(reviewTitleOf("次の作業項目を実装してください。")).toBe(null);
  });
});

describe("the shapes of the answers", () => {
  test("takes the shape of the review report", () => {
    expect(
      isReviewReportSchema(
        JSON.stringify({ properties: { summary: {}, findings: {} } }),
      ),
    ).toBe(true);
  });

  test("does not take the shape of an investigation report", () => {
    expect(
      isReviewReportSchema(JSON.stringify({ properties: { conclusion: {} } })),
    ).toBe(false);
  });

  test("takes the shape of the decision to run the code", () => {
    expect(
      isReviewTriageSchema(
        JSON.stringify({ properties: { safeToExecute: {}, reason: {} } }),
      ),
    ).toBe(true);
  });
});

describe("reviewOutputFor", () => {
  test("gives two findings for the pull request of the viewer", () => {
    expect(reviewOutputFor(REVIEW_ITEM_TITLES.findings).findings).toHaveLength(
      2,
    );
  });

  test("gives no finding for the pull request from a fork", () => {
    expect(reviewOutputFor(REVIEW_ITEM_TITLES.readOnly).findings).toEqual([]);
  });

  test("gives a short review for another title", () => {
    expect(reviewOutputFor(null).findings).toEqual([]);
  });
});
