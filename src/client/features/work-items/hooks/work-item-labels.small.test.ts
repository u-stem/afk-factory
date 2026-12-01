import { describe, expect, test } from "bun:test";
import {
  isWorkItemKind,
  WORK_ITEM_KINDS,
} from "@/client/features/work-items/hooks/work-item-labels";

describe("isWorkItemKind", () => {
  test.each(["feature", "bug", "chore"])("accepts a kind (%s)", (value) => {
    expect(isWorkItemKind(value)).toBe(true);
  });

  test.each([
    ["unknown value", "task"],
    ["inherited property", "toString"],
  ])("rejects other values (%s)", (_case, value) => {
    expect(isWorkItemKind(value)).toBe(false);
  });
});

describe("WORK_ITEM_KINDS", () => {
  test("lists the kinds with feature first", () => {
    expect(WORK_ITEM_KINDS).toEqual(["feature", "bug", "chore"]);
  });
});
