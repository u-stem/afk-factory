import { describe, expect, test } from "bun:test";

import { decisionsOf } from "@/server/domain/pre-pr-review-fix";
import { REVIEW_REPORT_FORMAT } from "@/server/infrastructure/review-report";

import {
  preReviewFixAnswers,
  preReviewNotFixedAnswers,
  preReviewNotFixedOutput,
  preReviewOutput,
} from "./pre-review-fixtures";

const FACTS = {
  headSha: "a".repeat(40),
  mode: "read_only",
  executed: false,
  ranCommand: false,
  stopReason: null,
  ciFailed: false,
  aspects: ["acceptance", "impact"],
} as const;

describe("preReviewOutput", () => {
  test("is a report that the server reads, with one finding of each label", () => {
    const report = REVIEW_REPORT_FORMAT.parse(preReviewOutput(), FACTS);

    expect(report?.findings.map((finding) => finding.label)).toEqual([
      "must",
      "nits",
      "imo",
      "q",
    ]);
  });

  test("leaves one thing unverified", () => {
    expect(preReviewOutput().unverified).toHaveLength(1);
  });
});

describe("preReviewFixAnswers", () => {
  test("answers every finding of the report", () => {
    expect(preReviewFixAnswers()).toHaveLength(
      preReviewOutput().findings.length,
    );
  });

  test("fixes two, declines one and answers the question", () => {
    expect(preReviewFixAnswers().map((answer) => answer.status)).toEqual([
      "fixed",
      "fixed",
      "declined",
      "answered",
    ]);
  });

  test("answers a question only to a finding with the label q", () => {
    expect(
      preReviewFixAnswers().flatMap((answer, index) =>
        answer.status === "answered"
          ? [preReviewOutput().findings[index]?.label]
          : [],
      ),
    ).toEqual(["q"]);
  });
});

describe("preReviewNotFixedOutput", () => {
  test("is a report that the server reads", () => {
    expect(
      REVIEW_REPORT_FORMAT.parse(preReviewNotFixedOutput(), FACTS)?.findings,
    ).toHaveLength(4);
  });

  test("turns the claimed fix into a finding that could not be fixed", () => {
    expect(
      decisionsOf(
        preReviewNotFixedOutput().findings.length,
        preReviewNotFixedAnswers().map((answer, index) => ({
          finding: index + 1,
          ...answer,
        })),
        "verification_failed",
      ).map((decision) => decision.status),
    ).toEqual(["unfixed", "unconfirmed", "declined", "answered"]);
  });
});
