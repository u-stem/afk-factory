import { describe, expect, test } from "bun:test";

import {
  type ScreenPlace,
  screenTransition,
} from "@/client/lib/screen-transition";

const at = (
  pathname: string,
  historyIndex: number,
  screen = pathname,
): ScreenPlace => ({ pathname, historyIndex, screen });

describe("screenTransition", () => {
  test.each<[string, ScreenPlace, ScreenPlace]>([
    ["the list to a task", at("/", 0), at("/items/a", 1)],
    ["the menu to the settings", at("/menu", 3), at("/settings", 4)],
    ["a task to its parent", at("/items/a", 1), at("/items/b", 2)],
    [
      "the proposals to one of them",
      at("/proposals", 1),
      at("/proposals/3", 2),
    ],
    ["a proposal to its task", at("/proposals/3", 1), at("/items/a", 2)],
    [
      "the quality to the proposals",
      at("/stats/quality", 1, "/stats"),
      at("/proposals", 2),
    ],
    ["forward in the history", at("/", 0), at("/history", 1)],
    [
      "a product to its settings",
      at("/products/p", 2),
      at("/products/p/settings", 3),
    ],
  ])("goes forward (%s)", (_case, from, to) => {
    expect(screenTransition(from, to)).toBe("screen-forward");
  });

  test.each<[string, ScreenPlace, ScreenPlace]>([
    ["the history goes back", at("/items/a", 1), at("/", 0)],
    ["back to a task", at("/items/b", 2), at("/items/a", 1)],
    [
      "back to a screen of another item of the bar",
      at("/items/a", 2),
      at("/stats/overview", 1),
    ],
    [
      "up to the list from a task opened directly",
      at("/items/a", 0),
      at("/", 1),
    ],
    [
      "up to the menu from a screen behind it",
      at("/settings/work", 0),
      at("/menu", 1),
    ],
    [
      "up to the proposals from one opened directly",
      at("/proposals/3", 0),
      at("/proposals", 1),
    ],
    [
      "up to the statistics from the proposals opened directly",
      at("/proposals", 0),
      at("/stats/quality", 1),
    ],
    [
      "up to the product from its settings opened directly",
      at("/products/p/settings", 0),
      at("/products/p", 1),
    ],
  ])("goes back (%s)", (_case, from, to) => {
    expect(screenTransition(from, to)).toBe("screen-back");
  });

  test.each<[string, ScreenPlace | undefined, ScreenPlace]>([
    ["the first screen", undefined, at("/", 0)],
    [
      "a tab of the same screen",
      at("/items/a", 1, "a"),
      at("/items/a/runs", 2, "a"),
    ],
    ["between the items of the bar", at("/", 0), at("/menu", 1)],
    [
      "back between the items of the bar",
      at("/menu", 1),
      at("/stats/overview", 0),
    ],
    [
      "from a task to another item of the bar",
      at("/items/a", 1),
      at("/menu", 2),
    ],
    ["from the settings to the list", at("/settings", 2), at("/", 3)],
    [
      "the greeting after being away",
      at("/items/a", 1),
      at("/welcome-back", 2),
    ],
    ["the address is replaced", at("/items/a", 1), at("/items/b", 1)],
  ])("does not move (%s)", (_case, from, to) => {
    expect(screenTransition(from, to)).toBeUndefined();
  });
});
