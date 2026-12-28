import { describe, expect, test } from "bun:test";

import { historyEmptyText } from "@/client/features/work-items/lib/history-empty-text";

describe("historyEmptyText", () => {
  test.each([
    ["nothing is finished", 0, "work", "終了したタスクはまだありません。"],
    ["everything is shown", 3, "all", "終了したタスクはまだありません。"],
    [
      "only reviews and audits are finished",
      3,
      "work",
      "終了したタスクは、レビューと監査のほかにありません。",
    ],
  ] as const)("tells that %s", (_case, finishedCount, view, text) => {
    expect(historyEmptyText({ inProduct: false, finishedCount, view })).toBe(
      text,
    );
  });

  test.each(["work", "all"] as const)(
    "names the product on its page (%s)",
    (view) => {
      expect(
        historyEmptyText({ inProduct: true, finishedCount: 3, view }),
      ).toStartWith("このプロダクトの終了したタスク");
    },
  );
});
