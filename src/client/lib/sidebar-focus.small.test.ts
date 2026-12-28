import { describe, expect, test } from "bun:test";

import { decideBrandFocus } from "@/client/lib/sidebar-focus";

describe("decideBrandFocus", () => {
  test.each<[string, boolean, boolean]>([
    ["focus was elsewhere", false, true],
    ["focus is still usable", true, false],
  ])("keeps focus where it is (%s)", (_case, focusWasInRow, focusLost) => {
    expect(
      decideBrandFocus({ collapsed: true, focusWasInRow, focusLost }),
    ).toBe("keep");
  });

  test("hands focus to the logo button after collapsing", () => {
    expect(
      decideBrandFocus({
        collapsed: true,
        focusWasInRow: true,
        focusLost: true,
      }),
    ).toBe("logo");
  });

  test("hands focus to the close button after expanding", () => {
    expect(
      decideBrandFocus({
        collapsed: false,
        focusWasInRow: true,
        focusLost: true,
      }),
    ).toBe("close");
  });
});
