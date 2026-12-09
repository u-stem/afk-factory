import { describe, expect, test } from "bun:test";

import { createCommentIntakeHolds } from "@/server/application/comment-intake-holds";

describe("createCommentIntakeHolds", () => {
  test("holds nothing at first", () => {
    expect(createCommentIntakeHolds().isHeld("item-1")).toBe(false);
  });

  test("holds an item that was marked", () => {
    const holds = createCommentIntakeHolds();

    holds.set("item-1", true);

    expect(holds.isHeld("item-1")).toBe(true);
  });

  test("releases an item", () => {
    const holds = createCommentIntakeHolds();
    holds.set("item-1", true);

    holds.set("item-1", false);

    expect(holds.isHeld("item-1")).toBe(false);
  });

  test("keeps the other items when it releases one", () => {
    const holds = createCommentIntakeHolds();
    holds.set("item-1", true);
    holds.set("item-2", true);

    holds.set("item-1", false);

    expect(holds.isHeld("item-2")).toBe(true);
  });

  test("keeps only the items that it is told to retain", () => {
    const holds = createCommentIntakeHolds();
    holds.set("item-1", true);
    holds.set("item-2", true);

    holds.retain(new Set(["item-2"]));

    expect([holds.isHeld("item-1"), holds.isHeld("item-2")]).toEqual([
      false,
      true,
    ]);
  });
});
