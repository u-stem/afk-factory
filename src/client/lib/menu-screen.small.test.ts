import { expect, test } from "bun:test";

import { isMenuPath, MENU_SCREEN } from "@/client/lib/menu-screen";

test.each([
  MENU_SCREEN.href,
  "/menu/",
  "/stats",
  "/stats/reviews",
  "/scheduled-checks",
  "/products/p1",
  "/products/p1/history",
  "/products/p1/settings",
  "/settings",
  "/settings/agent",
  "/docs/overview",
])("counts %s as a screen of the menu", (path) => {
  expect(isMenuPath(path)).toBe(true);
});

test.each(["/", "/history", "/items/w1/runs", "/proposals", "/menus", ""])(
  "leaves %p out of the menu",
  (path) => {
    expect(isMenuPath(path)).toBe(false);
  },
);
