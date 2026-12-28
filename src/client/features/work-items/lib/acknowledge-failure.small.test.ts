import { describe, expect, test } from "bun:test";

import { acknowledgeFailureOf } from "@/client/features/work-items/lib/acknowledge-failure";

describe("acknowledgeFailureOf", () => {
  test("reloads and says so when the item is gone", () => {
    expect(acknowledgeFailureOf("not_found")).toEqual({
      reload: true,
      message: "確認済みにできませんでした。タスクが見つかりません。",
    });
  });

  test.each(["network", "server", "conflict"] as const)(
    "asks to try again for a failure (%s)",
    (reason) => {
      expect(acknowledgeFailureOf(reason)).toEqual({
        reload: false,
        message: "確認済みにできませんでした。もう一度お試しください。",
      });
    },
  );
});
