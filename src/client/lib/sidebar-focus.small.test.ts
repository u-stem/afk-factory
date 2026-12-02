import { describe, expect, test } from "bun:test";

import {
  decideBrandFocus,
  decideDrawerCloseFocus,
} from "@/client/lib/sidebar-focus";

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

describe("decideDrawerCloseFocus", () => {
  test("leaves focus to the arrival rule when the drawer closed on another screen", () => {
    expect(
      decideDrawerCloseFocus({
        openedPath: "/",
        closedPath: "/settings",
        openButtonShown: true,
      }),
    ).toBe("keep");
  });

  test("focuses the open button when the drawer closed on the same screen", () => {
    expect(
      decideDrawerCloseFocus({
        openedPath: "/",
        closedPath: "/",
        openButtonShown: true,
      }),
    ).toBe("open-button");
  });

  test("focuses the heading when the screen has no open button", () => {
    expect(
      decideDrawerCloseFocus({
        openedPath: "/items/a",
        closedPath: "/items/a",
        openButtonShown: false,
      }),
    ).toBe("heading");
  });
});
