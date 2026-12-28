import { describe, expect, test } from "bun:test";

import { historyEmptyText } from "@/client/features/work-items/lib/history-empty-text";
import { WORK_ONLY } from "@/client/features/work-items/lib/work-filter";

const BUGS = [...WORK_ONLY, { field: "kind", values: ["bug"] }] as const;

describe("historyEmptyText", () => {
  test.each([
    ["nothing is finished", 0, WORK_ONLY, "終了したタスクはまだありません。"],
    ["nothing is finished", 0, BUGS, "終了したタスクはまだありません。"],
    ["everything is shown", 3, [], "終了したタスクはまだありません。"],
    [
      "only reviews and audits are finished",
      3,
      WORK_ONLY,
      "終了したタスクは、レビューと監査のほかにありません。",
    ],
    ["nothing matches", 3, BUGS, "条件に合うタスクはありません。"],
  ] as const)("tells that %s", (_case, finishedCount, filter, text) => {
    expect(historyEmptyText({ inProduct: false, finishedCount, filter })).toBe(
      text,
    );
  });

  test.each([
    ["the work", WORK_ONLY],
    ["everything", []],
  ] as const)("names the product on its page (%s)", (_case, filter) => {
    expect(
      historyEmptyText({ inProduct: true, finishedCount: 3, filter }),
    ).toStartWith("このプロダクトの終了したタスク");
  });
});
