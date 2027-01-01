import { describe, expect, test } from "bun:test";

import { errorToastMs } from "@/client/lib/toast-duration";

describe("errorToastMs", () => {
  test("keeps the usual time for a short sentence", () => {
    expect(errorToastMs("削除できませんでした。")).toBe(4000);
  });

  test("gives a sentence that goes on to what to do the time to be read", () => {
    expect(
      errorToastMs(
        "作業のフォルダが見つからないため、承認できませんでした。中止してやり直してください。",
      ),
    ).toBe(7040);
  });

  test("does not stay over the screen longer than ten seconds", () => {
    expect(errorToastMs("あ".repeat(200))).toBe(10_000);
  });
});
