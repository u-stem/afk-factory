import { describe, expect, test } from "bun:test";

import { nextPullRequestCheckText } from "@/client/features/work-items/lib/next-check";

const TOKYO = "Asia/Tokyo";
// 東京の 2026年12月9日 9:07。
const NOW = new Date("2026-12-09T00:07:00.000Z");

describe("nextPullRequestCheckText", () => {
  test("tells the time of the next check as a time only for today", () => {
    expect(
      nextPullRequestCheckText(
        "in_review",
        "2026-12-09T00:10:00.000Z",
        NOW,
        TOKYO,
      ),
    ).toBe("次は 9:10 に状態を確かめます");
  });

  test("tells the date too when the next check is not today", () => {
    expect(
      nextPullRequestCheckText(
        "in_review",
        "2026-12-09T15:05:00.000Z",
        NOW,
        TOKYO,
      ),
    ).toBe("次は 12月10日 0:05 に状態を確かめます");
  });

  test.each([
    "todo",
    "on_hold",
    "running",
    "paused",
    "done",
    "canceled",
    "failed",
  ] as const)("tells nothing for an item that is %s", (status) => {
    expect(
      nextPullRequestCheckText(status, "2026-12-09T00:10:00.000Z", NOW, TOKYO),
    ).toBeUndefined();
  });

  test("tells nothing while the time is not known", () => {
    expect(
      nextPullRequestCheckText("in_review", null, NOW, TOKYO),
    ).toBeUndefined();
  });

  test("tells nothing while the factory has not been read", () => {
    expect(
      nextPullRequestCheckText("in_review", undefined, NOW, TOKYO),
    ).toBeUndefined();
  });
});
