import { describe, expect, test } from "bun:test";

import { REVIEW_REPORT_FORMAT } from "@/server/infrastructure/review-report";

import { preReviewOutput } from "./pre-review-fixtures";

describe("preReviewOutput", () => {
  test("is a report that the server reads, with a finding that must be fixed and a small one", () => {
    const report = REVIEW_REPORT_FORMAT.parse(preReviewOutput(), {
      headSha: "a".repeat(40),
      mode: "read_only",
      executed: false,
      stopReason: null,
    });

    expect(report?.findings.map((finding) => finding.label)).toEqual([
      "must",
      "nits",
    ]);
  });

  test("leaves one thing unverified", () => {
    expect(preReviewOutput().unverified).toHaveLength(1);
  });
});
