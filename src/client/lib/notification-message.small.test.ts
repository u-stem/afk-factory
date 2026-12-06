import { describe, expect, test } from "bun:test";

import { parseNavigateMessage } from "@/client/lib/notification-message";

describe("parseNavigateMessage", () => {
  test("returns the path of a navigate message", () => {
    expect(
      parseNavigateMessage({ type: "navigate", url: "/items/item-1/runs" }),
    ).toBe("/items/item-1/runs");
  });

  test.each([
    ["not an object", "navigate"],
    ["null", null],
    ["another type", { type: "other", url: "/" }],
    ["no path", { type: "navigate" }],
    ["a path that is not a string", { type: "navigate", url: 1 }],
    ["a path without the leading slash", { type: "navigate", url: "items" }],
    ["an address of another site", { type: "navigate", url: "//evil.test/" }],
    ["a full address", { type: "navigate", url: "https://evil.test/" }],
  ])("returns nothing for %s", (_case, data) => {
    expect(parseNavigateMessage(data)).toBeNull();
  });
});
