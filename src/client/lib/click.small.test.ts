import { describe, expect, test } from "bun:test";

import { isPlainClick } from "@/client/lib/click";

describe("isPlainClick", () => {
  const PLAIN = {
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
  };

  test("accepts a primary click without modifier keys", () => {
    expect(isPlainClick(PLAIN)).toBe(true);
  });

  test.each([
    ["middle button", { button: 1 }],
    ["meta key", { metaKey: true }],
    ["ctrl key", { ctrlKey: true }],
    ["shift key", { shiftKey: true }],
    ["alt key", { altKey: true }],
  ])("leaves the click to the browser (%s)", (_name, change) => {
    expect(isPlainClick({ ...PLAIN, ...change })).toBe(false);
  });
});
