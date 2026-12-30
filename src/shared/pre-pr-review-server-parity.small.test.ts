import { describe, expect, test } from "bun:test";

import {
  PRE_PR_REVIEW_FAILURE_REASONS,
  PRE_PR_REVIEW_SKIP_REASONS,
  prePrReviewReasonText,
} from "@/server/domain/pre-pr-review";
import { prePrReviewResultText } from "@/shared/pre-pr-review-text";

// サーバーは `shared` を import できないので、画面と `afktory show` の理由の文は、PR の本文の文の写しである。
// 2つの文が食い違わないことを、ここで確かめる(テストはどの層も import できる)。

describe("the reason of a review that was skipped", () => {
  test.each(PRE_PR_REVIEW_SKIP_REASONS)(
    "says %s in the same words on the screen as in the pull request",
    (reason) => {
      expect(
        prePrReviewResultText({ outcome: "skipped", reason, report: null }),
      ).toBe(`見送り（${prePrReviewReasonText(reason)}）`);
    },
  );
});

describe("the reason of a review that did not finish", () => {
  // 読み戻せない記録(`unreadable_record`)は、PR の本文では、わざと別の文にしている。
  test.each(
    PRE_PR_REVIEW_FAILURE_REASONS.filter(
      (reason) => reason !== "unreadable_record",
    ),
  )(
    "says %s in the same words on the screen as in the pull request",
    (reason) => {
      expect(
        prePrReviewResultText({ outcome: "failed", reason, report: null }),
      ).toBe(`失敗（${prePrReviewReasonText(reason)}）`);
    },
  );
});
