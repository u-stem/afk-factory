import { describe, expect, test } from "bun:test";

import { historyEmptyText } from "@/client/features/work-items/lib/history-empty-text";

describe("historyEmptyText", () => {
  test.each([
    ["nothing is finished", 0, "work", "終了した作業項目はまだありません。"],
    ["everything is shown", 3, "all", "終了した作業項目はまだありません。"],
    [
      "only reviews and audits are finished",
      3,
      "work",
      "終了した作業項目は、レビューと監査のほかにありません。",
    ],
    [
      "no review is finished",
      3,
      "reviews",
      "終了したレビューはまだありません。",
    ],
    ["no audit is finished", 3, "audits", "終了した監査はまだありません。"],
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
      ).toStartWith("このプロダクトの終了した作業項目");
    },
  );
});
