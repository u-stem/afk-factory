import { describe, expect, test } from "bun:test";

import {
  doneTabEmptyText,
  isFirstRun,
  tabEmptyText,
} from "@/client/features/work-items/lib/tab-empty-text";

describe("tabEmptyText", () => {
  test.each([
    ["attention", "対応が必要な作業項目はありません。"],
    ["auto", "自動で進める作業項目はありません。"],
    ["held", "保留中の作業項目はありません。"],
    ["done", "終了した作業項目はまだありません。"],
  ] as const)("says the %s tab is empty", (tab, expected) => {
    expect(tabEmptyText(tab, false, false)).toBe(expected);
  });

  test.each([
    ["attention", "このプロダクトの対応が必要な作業項目はありません。"],
    ["auto", "このプロダクトの自動で進める作業項目はありません。"],
    ["held", "このプロダクトの保留中の作業項目はありません。"],
    ["done", "このプロダクトの終了した作業項目はまだありません。"],
  ] as const)(
    "names the product when the %s tab is in its page",
    (tab, expected) => {
      expect(tabEmptyText(tab, true, false)).toBe(expected);
    },
  );
});

describe("tabEmptyText in the first run", () => {
  test.each(["attention", "auto", "held", "done"] as const)(
    "says there are no work items yet on the %s tab",
    (tab) => {
      expect(tabEmptyText(tab, false, true)).toBe("作業項目はまだありません。");
    },
  );

  test.each(["attention", "auto", "held", "done"] as const)(
    "names the product on the %s tab of its page",
    (tab) => {
      expect(tabEmptyText(tab, true, true)).toBe(
        "このプロダクトの作業項目はまだありません。",
      );
    },
  );
});

describe("doneTabEmptyText", () => {
  const WORK = {
    inProduct: false,
    firstRun: false,
    finishedCount: 3,
    view: "work",
  } as const;

  test("says only reviews and audits have finished when they are left out", () => {
    expect(doneTabEmptyText(WORK)).toBe(
      "終了した作業項目は、レビューと監査のほかにありません。",
    );
  });

  test.each([
    ["reviews", "終了したレビューはまだありません。"],
    ["audits", "終了した監査はまだありません。"],
  ] as const)("says no %s have finished yet", (view, expected) => {
    expect(doneTabEmptyText({ ...WORK, view })).toBe(expected);
  });

  test("names the product when only its reviews and audits have finished", () => {
    expect(doneTabEmptyText({ ...WORK, inProduct: true })).toBe(
      "このプロダクトの終了した作業項目は、レビューと監査のほかにありません。",
    );
  });

  test.each([
    ["nothing has finished", { finishedCount: 0 }],
    ["everything is listed", { view: "all" }],
  ] as const)("says nothing has finished yet when %s", (_case, change) => {
    expect(doneTabEmptyText({ ...WORK, ...change })).toBe(
      "終了した作業項目はまだありません。",
    );
  });

  test("keeps the text of the first run", () => {
    expect(
      doneTabEmptyText({ ...WORK, firstRun: true, finishedCount: 0 }),
    ).toBe("作業項目はまだありません。");
  });
});

describe("isFirstRun", () => {
  test("is true when nothing is in any tab and nothing has finished", () => {
    expect(isFirstRun({ attention: 0, auto: 0, held: 0 }, 0)).toBe(true);
  });

  test.each([
    [{ attention: 1, auto: 0, held: 0 }],
    [{ attention: 0, auto: 1, held: 0 }],
    [{ attention: 0, auto: 0, held: 1 }],
  ])("is false when a tab has an item (%j)", (counts) => {
    expect(isFirstRun(counts, 0)).toBe(false);
  });

  test("is false when items have finished", () => {
    expect(isFirstRun({ attention: 0, auto: 0, held: 0 }, 3)).toBe(false);
  });
});
