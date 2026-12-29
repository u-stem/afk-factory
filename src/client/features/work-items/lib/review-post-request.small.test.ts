import { describe, expect, test } from "bun:test";

import { reviewPostFailureOf } from "@/client/features/work-items/lib/review-post-request";

describe("reviewPostFailureOf", () => {
  test("reloads and says the head moved when the pull request moved", () => {
    expect(
      reviewPostFailureOf({
        ok: false,
        reason: "conflict",
        conflict: "head_moved",
      }),
    ).toEqual({
      reload: true,
      retry: false,
      message:
        "PR の先頭がレビューしたコミットから動いたので投稿できません。報告は古いコミットについてのものです。「やり直す」でもう一度レビューできます。",
    });
  });

  test("reloads and says the review cannot be posted when the state moved", () => {
    expect(
      reviewPostFailureOf({
        ok: false,
        reason: "conflict",
        conflict: "not_postable",
      }),
    ).toEqual({
      reload: true,
      retry: false,
      message: "このレビューは、今は GitHub に投稿できません。",
    });
  });

  test("reloads and says the review cannot be posted when the item is gone", () => {
    expect(reviewPostFailureOf({ ok: false, reason: "not_found" })).toEqual({
      reload: true,
      retry: false,
      message: "このレビューは、今は GitHub に投稿できません。",
    });
  });

  test("offers another try without reloading when the pull request could not be read", () => {
    expect(reviewPostFailureOf({ ok: false, reason: "read_failed" })).toEqual({
      reload: false,
      retry: true,
      message: "GitHub で PR を読めませんでした。もう一度試してください。",
    });
  });

  test.each(["network", "server"] as const)(
    "asks to try again without reloading (%s)",
    (reason) => {
      expect(reviewPostFailureOf({ ok: false, reason })).toEqual({
        reload: false,
        retry: true,
        message: "投稿を依頼できませんでした。もう一度試してください。",
      });
    },
  );
});
