import { describe, expect, test } from "bun:test";

import { rereviewFailureOf } from "@/client/features/work-items/lib/rereview-request";

describe("rereviewFailureOf", () => {
  test("reloads and says why the re-review was refused", () => {
    expect(
      rereviewFailureOf({
        ok: false,
        reason: "conflict",
        conflict: "head_moved",
      }),
    ).toEqual({
      reload: true,
      retry: false,
      message:
        "PR の先頭が修正の push したコミットから動いたので再レビューを頼めません。",
    });
  });

  test("reloads and says it cannot be asked for when the item is gone", () => {
    expect(rereviewFailureOf({ ok: false, reason: "not_found" })).toEqual({
      reload: true,
      retry: false,
      message: "このタスクはいま再レビューを頼めません。",
    });
  });

  test("offers another try without reloading when the pull request could not be read", () => {
    expect(rereviewFailureOf({ ok: false, reason: "read_failed" })).toEqual({
      reload: false,
      retry: true,
      message: "GitHub で PR を読めませんでした。もう一度試してください。",
    });
  });

  test.each(["network", "server"] as const)(
    "asks to try again without reloading (%s)",
    (reason) => {
      expect(rereviewFailureOf({ ok: false, reason })).toEqual({
        reload: false,
        retry: true,
        message: "再レビューを頼めませんでした。もう一度試してください。",
      });
    },
  );
});
