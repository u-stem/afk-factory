import { describe, expect, test } from "bun:test";

import { createCommentIntakeHolds } from "@/server/application/comment-intake-holds";

describe("createCommentIntakeHolds", () => {
  test("holds nothing at first", () => {
    expect(createCommentIntakeHolds().holdOf("item-1")).toBeNull();
  });

  test("holds an item for the reason that was given", () => {
    const holds = createCommentIntakeHolds();

    holds.set("item-1", "overflow");

    expect(holds.holdOf("item-1")).toBe("overflow");
  });

  test("replaces the reason of an item", () => {
    const holds = createCommentIntakeHolds();
    holds.set("item-1", "head");

    holds.set("item-1", "overflow");

    expect(holds.holdOf("item-1")).toBe("overflow");
  });

  test("releases an item", () => {
    const holds = createCommentIntakeHolds();
    holds.set("item-1", "head");

    holds.set("item-1", null);

    expect(holds.holdOf("item-1")).toBeNull();
  });

  test("keeps the other items when it releases one", () => {
    const holds = createCommentIntakeHolds();
    holds.set("item-1", "head");
    holds.set("item-2", "head");

    holds.set("item-1", null);

    expect(holds.holdOf("item-2")).toBe("head");
  });

  test("keeps only the items that it is told to retain", () => {
    const holds = createCommentIntakeHolds();
    holds.set("item-1", "head");
    holds.set("item-2", "head");

    holds.retain(new Set(["item-2"]));

    expect([holds.holdOf("item-1"), holds.holdOf("item-2")]).toEqual([
      null,
      "head",
    ]);
  });
});
