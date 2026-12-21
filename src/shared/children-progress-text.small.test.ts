import { describe, expect, test } from "bun:test";

import {
  childrenHoldText,
  childrenProgressText,
  childrenStalled,
} from "@/shared/children-progress-text";

const PROGRESS = { done: 1, total: 4, stalled: false, trashed: false };

describe("childrenProgressText", () => {
  test("counts the children that are done", () => {
    expect(childrenProgressText({ ...PROGRESS, done: 2 })).toBe(
      "子 2 / 4 完了",
    );
  });

  test("says that a child failed or was canceled", () => {
    expect(childrenProgressText({ ...PROGRESS, stalled: true })).toBe(
      "子 1 / 4 完了。失敗か中止の子があるため、自動では完了にしません",
    );
  });

  test("says that a child is in the trash", () => {
    expect(childrenProgressText({ ...PROGRESS, trashed: true })).toBe(
      "子 1 / 4 完了。ごみ箱の子があるため、自動では完了にしません",
    );
  });
});

describe("childrenHoldText", () => {
  test.each([
    [false, false, undefined],
    [true, false, "失敗か中止の子があるため、自動では完了にしません"],
    [false, true, "ごみ箱の子があるため、自動では完了にしません"],
    [
      true,
      true,
      "失敗か中止の子と、ごみ箱の子があるため、自動では完了にしません",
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
