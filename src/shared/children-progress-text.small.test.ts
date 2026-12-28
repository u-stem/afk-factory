import { describe, expect, test } from "bun:test";

import {
  childBlockedByText,
  childrenHeadingText,
  childrenHoldText,
  childrenProgressText,
  childrenStalled,
} from "@/shared/children-progress-text";

const PROGRESS = { done: 1, total: 4, stalled: false, trashed: false };

describe("childrenProgressText", () => {
  test("counts the children that are done", () => {
    expect(childrenProgressText({ ...PROGRESS, done: 2 })).toBe(
      "サブタスク 2 / 4 完了",
    );
  });

  test("says that a child failed or was canceled", () => {
    expect(childrenProgressText({ ...PROGRESS, stalled: true })).toBe(
      "サブタスク 1 / 4 完了。失敗か中止のサブタスクがあるため、自動では完了にしません",
    );
  });

  test("says that a child is in the trash", () => {
    expect(childrenProgressText({ ...PROGRESS, trashed: true })).toBe(
      "サブタスク 1 / 4 完了。ごみ箱のサブタスクがあるため、自動では完了にしません",
    );
  });
});

describe("childrenHoldText", () => {
  test.each([
    [false, false, undefined],
    [true, false, "失敗か中止のサブタスクがあるため、自動では完了にしません"],
    [false, true, "ごみ箱のサブタスクがあるため、自動では完了にしません"],
    [
      true,
      true,
      "失敗か中止のサブタスクと、ごみ箱のサブタスクがあるため、自動では完了にしません",
    ],
  ] as const)(
    "answers for a stalled child %p and a child in the trash %p",
    (stalled, trashed, expected) => {
      expect(childrenHoldText({ ...PROGRESS, stalled, trashed })).toBe(
        expected,
      );
    },
  );
});

describe("childrenStalled", () => {
  test.each([
    ["awaiting_children", { ...PROGRESS, stalled: true }, true],
    ["awaiting_children", { ...PROGRESS, trashed: true }, true],
    ["awaiting_children", PROGRESS, false],
    ["awaiting_children", null, false],
    ["running", { ...PROGRESS, stalled: true }, false],
  ] as const)("answers for %s and %j", (status, childrenProgress, expected) => {
    expect(childrenStalled({ status, childrenProgress })).toBe(expected);
  });
});

describe("childrenHeadingText", () => {
  test("counts the children that are done and adds up what they cost", () => {
    expect(
      childrenHeadingText(PROGRESS, [{ costUsd: 11.87 }, { costUsd: 0.5 }]),
    ).toBe("1 / 4 完了 · 合計 $12.37");
  });

  test("leaves out the total while no child has cost anything", () => {
    expect(childrenHeadingText(PROGRESS, [{ costUsd: 0 }])).toBe("1 / 4 完了");
  });
});

describe("childBlockedByText", () => {
  test("names the items that block the child by their numbers", () => {
    expect(childBlockedByText([21, 22])).toBe("ブロック元: AFK-21、AFK-22");
  });

  test.each([
    ["that nothing blocks", []],
    // 欄を持たない古いサーバーの応答。
    ["whose blockers are not known", undefined],
  ])("says nothing for a child %s", (_case, numbers) => {
    expect(childBlockedByText(numbers)).toBeUndefined();
  });
});
