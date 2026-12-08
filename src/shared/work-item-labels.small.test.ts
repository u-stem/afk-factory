import { describe, expect, test } from "bun:test";

import {
  isWorkItemKind,
  KIND_LABELS,
  WORK_ITEM_KINDS,
} from "@/shared/work-item-labels";

describe("isWorkItemKind", () => {
  test.each(["feature", "bug", "chore", "setup"])(
    "accepts a kind (%s)",
    (value) => {
      expect(isWorkItemKind(value)).toBe(true);
    },
  );

  test.each([
    ["unknown value", "task"],
    ["inherited property", "toString"],
  ])("rejects other values (%s)", (_case, value) => {
    expect(isWorkItemKind(value)).toBe(false);
  });
});

describe("KIND_LABELS", () => {
  test("calls the setup kind 初期設定", () => {
    expect(KIND_LABELS.setup).toBe("初期設定");
  });
});

describe("WORK_ITEM_KINDS", () => {
  test("lists the kinds with feature first", () => {
    expect(WORK_ITEM_KINDS).toEqual(["feature", "bug", "chore", "setup"]);
  });
});
