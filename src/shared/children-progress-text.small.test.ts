import { describe, expect, test } from "bun:test";

import {
  childDependsText,
  childrenCountText,
  childrenHoldText,
  childrenProgressText,
  childrenStalled,
} from "@/shared/children-progress-text";

const PROGRESS = { done: 1, total: 4, stalled: false, trashed: false };

describe("childrenProgressText", () => {
  test("counts the children that are done", () => {
    expect(childrenProgressText({ ...PROGRESS, done: 2 })).toBe(
      "サブ項目 2 / 4 完了",
    );
  });

  test("says that a child failed or was canceled", () => {
    expect(childrenProgressText({ ...PROGRESS, stalled: true })).toBe(
      "サブ項目 1 / 4 完了。失敗か中止のサブ項目があるため、自動では完了にしません",
    );
  });

  test("says that a child is in the trash", () => {
    expect(childrenProgressText({ ...PROGRESS, trashed: true })).toBe(
      "サブ項目 1 / 4 完了。ごみ箱のサブ項目があるため、自動では完了にしません",
    );
  });
});

describe("childrenHoldText", () => {
  test.each([
    [false, false, undefined],
    [true, false, "失敗か中止のサブ項目があるため、自動では完了にしません"],
    [false, true, "ごみ箱のサブ項目があるため、自動では完了にしません"],
    [
      true,
      true,
      "失敗か中止のサブ項目と、ごみ箱のサブ項目があるため、自動では完了にしません",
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

describe("childrenCountText", () => {
  test("counts the children that are done against all of them", () => {
    expect(childrenCountText(PROGRESS)).toBe("1 / 4 完了");
  });
});

describe("childDependsText", () => {
  const SIBLINGS = [
    { number: 21, order: 1, dependsOn: [] },
    { number: 22, order: 2, dependsOn: [1] },
    { number: 23, order: 3, dependsOn: [2, 1] },
  ];

  test("names the earlier children by their numbers, in order, once each", () => {
    expect(childDependsText({ dependsOn: [2, 1, 2] }, SIBLINGS)).toBe(
      "AFK-21、AFK-22 の後",
    );
  });

  test("says nothing for a child that depends on no other", () => {
    expect(childDependsText({ dependsOn: [] }, SIBLINGS)).toBeUndefined();
  });

  test("leaves out an earlier child that was purged", () => {
    expect([
      childDependsText({ dependsOn: [1, 4] }, SIBLINGS),
      childDependsText({ dependsOn: [4] }, SIBLINGS),
    ]).toEqual(["AFK-21 の後", undefined]);
  });
});
