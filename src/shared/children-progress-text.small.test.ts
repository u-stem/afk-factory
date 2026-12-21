import { describe, expect, test } from "bun:test";

import {
  childrenProgressText,
  childrenStalled,
} from "@/shared/children-progress-text";

describe("childrenProgressText", () => {
  test("counts the children that are done", () => {
    expect(childrenProgressText({ done: 2, total: 4, stalled: false })).toBe(
      "子 2 / 4 完了",
    );
  });

  test("says that a child failed or was canceled", () => {
    expect(childrenProgressText({ done: 1, total: 4, stalled: true })).toBe(
      "子 1 / 4 完了。失敗か中止の子があるため、自動では完了にしません",
    );
  });
});

describe("childrenStalled", () => {
  test.each([
    ["awaiting_children", { done: 0, total: 2, stalled: true }, true],
    ["awaiting_children", { done: 0, total: 2, stalled: false }, false],
    ["awaiting_children", null, false],
    ["running", { done: 0, total: 2, stalled: true }, false],
  ] as const)("answers for %s and %j", (status, childrenProgress, expected) => {
    expect(childrenStalled({ status, childrenProgress })).toBe(expected);
  });
});
