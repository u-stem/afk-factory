import { describe, expect, test } from "bun:test";

import { reviewNoteOf } from "@/client/features/work-items/lib/review-note";

type Review = Parameters<typeof reviewNoteOf>[0];

function review(status: Review["status"], rest: Partial<Review> = {}): Review {
  return {
    status,
    findingCount: null,
    rereviewPending: false,
    findingFixWait: null,
    ...rest,
  };
}

describe("reviewNoteOf", () => {
  test.each<[string, Review, string]>([
    ["running", review("running"), "レビュー中"],
    [
      "waiting for another review",
      review("todo", { rereviewPending: true }),
      "再レビュー待ち",
    ],
    [
      "findings being fixed",
      review("reported", { findingCount: 2, findingFixWait: "fix_running" }),
      "指摘を修正中",
    ],
    ["failed", review("failed"), "失敗"],
  ])("says how far an unfinished review is (%s)", (_case, given, expected) => {
    expect(reviewNoteOf(given)).toBe(expected);
  });

  test("says only the number of findings that wait for a person", () => {
    expect(reviewNoteOf(review("reported", { findingCount: 2 }))).toBe(
      "指摘2件",
    );
  });

  test("keeps the state when the findings could not be counted", () => {
    expect(reviewNoteOf(review("reported"))).toBe("確認待ち");
  });

  test.each<[string, Review]>([
    ["no finding", review("reported", { findingCount: 0 })],
    ["finished without findings", review("done", { findingCount: 0 })],
    [
      "finished with findings already judged",
      review("done", { findingCount: 3 }),
    ],
  ])("says nothing when there is nothing to look at (%s)", (_case, given) => {
    expect(reviewNoteOf(given)).toBeUndefined();
  });
});
