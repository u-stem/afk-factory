import { describe, expect, test } from "bun:test";

import { reviewStateText } from "@/shared/review-link-text";

describe("reviewStateText for a review that waits for the factory", () => {
  test.each([
    ["handoff_pending", "指摘を渡す待ち"],
    ["fix_queued", "指摘の修正待ち"],
    ["fix_update_hold", "指摘の修正待ち"],
    ["fix_update_pending", "指摘の修正待ち"],
    ["fix_usage_threshold", "指摘の修正待ち"],
    ["fix_usage_limit", "指摘の修正待ち"],
    ["fix_running", "指摘を修正中"],
    ["rereview_pending", "再レビュー待ち"],
  ] as const)(
    "says what it waits for instead of the state (%s)",
    (wait, text) => {
      expect(
        reviewStateText({
          status: "reported",
          findingCount: 5,
          rereviewPending: false,
          findingFixWait: wait,
        }),
      ).toBe(text);
    },
  );

  test("keeps the state of a review that waits for nothing", () => {
    expect(
      reviewStateText({
        status: "reported",
        findingCount: 5,
        rereviewPending: false,
        findingFixWait: null,
      }),
    ).toBe("確認待ち・指摘5件");
  });
});

describe("reviewStateText", () => {
  test("says the number of findings of a review that waits for a person", () => {
    expect(
      reviewStateText({
        status: "reported",
        findingCount: 5,
        rereviewPending: false,
      }),
    ).toBe("確認待ち・指摘5件");
  });

  test("says no finding of a review that waits for a person", () => {
    expect(
      reviewStateText({
        status: "reported",
        findingCount: 0,
        rereviewPending: false,
      }),
    ).toBe("確認待ち・指摘なし");
  });

  test("says only the state when the number of findings is not known", () => {
    expect(
      reviewStateText({
        status: "reported",
        findingCount: null,
        rereviewPending: false,
      }),
    ).toBe("確認待ち");
  });

  test("says that the review is running", () => {
    expect(
      reviewStateText({
        status: "running",
        findingCount: 3,
        rereviewPending: false,
      }),
    ).toBe("レビュー中");
  });

  test("says that a re-review is waited for, whatever the earlier findings were", () => {
    expect(
      reviewStateText({
        status: "todo",
        findingCount: 3,
        rereviewPending: true,
      }),
    ).toBe("再レビュー待ち");
  });

  test("says only the findings of a review that was completed", () => {
    expect(
      reviewStateText({
        status: "done",
        findingCount: 0,
        rereviewPending: false,
      }),
    ).toBe("指摘なし");
  });

  test("says the number of findings of a completed review", () => {
    expect(
      reviewStateText({
        status: "done",
        findingCount: 2,
        rereviewPending: false,
      }),
    ).toBe("指摘2件");
  });

  test("says that a review was completed when the number of findings is not known", () => {
    expect(
      reviewStateText({
        status: "done",
        findingCount: null,
        rereviewPending: false,
      }),
    ).toBe("完了");
  });

  test.each([
    ["todo", "着手待ち"],
    ["failed", "失敗"],
    ["canceled", "中止"],
    ["on_hold", "保留"],
  ] as const)(
    "says only the state of a review in the state %s",
    (status, text) => {
      expect(
        reviewStateText({ status, findingCount: 4, rereviewPending: false }),
      ).toBe(text);
    },
  );
});
