import { describe, expect, test } from "bun:test";

import { isTabFocus } from "@/client/lib/tab-focus";

describe("isTabFocus", () => {
  test.each([
    ["tab just pressed", "Tab", 0, true],
    ["tab within the window", "Tab", 100, true],
    ["tab too long ago", "Tab", 101, false],
    ["other key", "Escape", 0, false],
    ["no key yet", undefined, 0, false],
  ])(
    "judges whether focus came from tab (%s)",
    (_case, lastKey, elapsedMs, expected) => {
      expect(isTabFocus(lastKey, elapsedMs)).toBe(expected);
    },
  );
});
