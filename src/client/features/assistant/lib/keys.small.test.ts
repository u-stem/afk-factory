import { describe, expect, test } from "bun:test";

import { isDismissKey, isSendKey } from "@/client/features/assistant/lib/keys";

const typed = { isComposing: false, keyCode: 27 };
const converting = { isComposing: true, keyCode: 229 };

const escape = {
  key: "Escape",
  defaultPrevented: false,
  nativeEvent: typed,
};
const enter = { key: "Enter", shiftKey: false, nativeEvent: typed };

describe("isDismissKey", () => {
  test("closes on Escape", () => {
    expect(isDismissKey(escape)).toBe(true);
  });

  test.each([
    ["another key", { ...escape, key: "Enter" }],
    ["used by another part", { ...escape, defaultPrevented: true }],
    ["cancelling a conversion", { ...escape, nativeEvent: converting }],
  ])("does not close (%s)", (_case, event) => {
    expect(isDismissKey(event)).toBe(false);
  });
});

describe("isSendKey", () => {
  test("sends on Enter", () => {
    expect(isSendKey(enter)).toBe(true);
  });

  test.each([
    ["another key", { ...enter, key: "a" }],
    ["a new line", { ...enter, shiftKey: true }],
    ["confirming a conversion", { ...enter, nativeEvent: converting }],
  ])("does not send (%s)", (_case, event) => {
    expect(isSendKey(event)).toBe(false);
  });
});
