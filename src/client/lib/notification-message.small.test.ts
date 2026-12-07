import { describe, expect, test } from "bun:test";

import {
  parseNavigateMessage,
  sameOriginPath,
} from "@/client/lib/notification-message";

const ORIGIN = "http://127.0.0.1:23500";

// サービスワーカーの写しも、同じ入力で確かめる(`pwa-routes.medium.test.ts`に同じ表がある)。
const DESTINATIONS: readonly (readonly [string, string, string | null])[] = [
  ["a normal path", "/items/item-1/runs", "/items/item-1/runs"],
  ["a path with a query and a hash", "/a?b=1#c", "/a?b=1#c"],
  ["the home", "/", "/"],
  ["a path without the leading slash", "items", "/items"],
  ["an address of the same site", `${ORIGIN}/settings`, "/settings"],
  ["a protocol-relative address", "//evil.test/", null],
  ["a backslash", "/\\evil.test", null],
  ["a tab", "/\t/evil.test", null],
  ["a newline", "/\n/evil.test", null],
  ["an absolute address of another site", "https://evil.test/", null],
  ["another port", "http://127.0.0.1:23501/", null],
  ["a script address", "javascript:alert(1)", null],
];

describe("sameOriginPath", () => {
  test.each(DESTINATIONS)("resolves %s", (_case, raw, expected) => {
    expect(sameOriginPath(raw, ORIGIN)).toBe(expected);
  });

  test("returns nothing when the address cannot be resolved", () => {
    expect(sameOriginPath("http://[", ORIGIN)).toBeNull();
  });
});

describe("parseNavigateMessage", () => {
  test("returns the path of a navigate message", () => {
    expect(
      parseNavigateMessage(
        { type: "navigate", url: "/items/item-1/runs" },
        ORIGIN,
      ),
    ).toBe("/items/item-1/runs");
  });

  test("returns nothing when the address leaves the site", () => {
    expect(
      parseNavigateMessage({ type: "navigate", url: "/\\evil.test" }, ORIGIN),
    ).toBeNull();
  });

  test.each([
    ["not an object", "navigate"],
    ["null", null],
    ["another type", { type: "other", url: "/" }],
    ["no path", { type: "navigate" }],
    ["a path that is not a string", { type: "navigate", url: 1 }],
  ])("returns nothing for %s", (_case, data) => {
    expect(parseNavigateMessage(data, ORIGIN)).toBeNull();
  });
});
