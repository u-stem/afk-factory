import { describe, expect, test } from "bun:test";

import {
  ANY_ARRIVAL,
  decideArrivalFocus,
  isOnScreen,
  isScreenOrTabOf,
  movedToAnotherScreen,
  shouldFocusAfterWait,
  wentBack,
} from "@/client/lib/arrival-focus";

describe("movedToAnotherScreen", () => {
  test("reports a move when the path changed", () => {
    expect(movedToAnotherScreen("/items/a", "/")).toBe(true);
  });

  test.each<[string, string, string]>([
    ["same path", "/items/a", "/items/a"],
    ["only a trailing slash differs", "/items/a/", "/items/a"],
  ])("reports no move (%s)", (_case, before, after) => {
    expect(movedToAnotherScreen(before, after)).toBe(false);
  });
});

describe("wentBack", () => {
  test("reports going back when the place in the history is earlier", () => {
    expect(wentBack(3, 2)).toBe(true);
  });

  test.each<[string, number | undefined, number | undefined]>([
    ["a link or going forward", 2, 3],
    ["the same place", 2, 2],
    ["the first screen", undefined, 0],
    ["the screen is not resolved yet", 2, undefined],
  ])("reports no going back (%s)", (_case, before, after) => {
    expect(wentBack(before, after)).toBe(false);
  });
});

describe("isOnScreen", () => {
  test.each<[string, string, string]>([
    ["same path", "/items/a", "/items/a"],
    ["the path has a trailing slash", "/items/a/", "/items/a"],
  ])("reports the screen (%s)", (_case, pathname, screen) => {
    expect(isOnScreen(pathname, screen)).toBe(true);
  });

  test("reports another screen", () => {
    expect(isOnScreen("/items/a", "/")).toBe(false);
  });
});

describe("isScreenOrTabOf", () => {
  test.each<[string, string, string]>([
    ["the screen itself", "/items/a", "/items/a"],
    ["a tab of the screen", "/items/a/runs", "/items/a"],
    ["the path has a trailing slash", "/items/a/", "/items/a"],
  ])("reports the screen (%s)", (_case, pathname, screen) => {
    expect(isScreenOrTabOf(pathname, screen)).toBe(true);
  });

  test.each<[string, string, string]>([
    ["another item whose id starts alike", "/items/ab", "/items/a"],
    ["the root holds no other path", "/items/a", "/"],
  ])("reports another screen (%s)", (_case, pathname, screen) => {
    expect(isScreenOrTabOf(pathname, screen)).toBe(false);
  });
});

describe("decideArrivalFocus", () => {
  test.each<[string, string | undefined, string | undefined]>([
    ["first resolution", undefined, "/"],
    ["same path", "/", "/"],
    ["same path with a trailing slash", "/items/a/", "/items/a"],
    ["path no longer resolved", "/", undefined],
  ])("keeps focus where it is (%s)", (_case, before, after) => {
    expect(decideArrivalFocus(before, after, ["/items/a"])).toEqual({
      kind: "keep",
    });
  });

  test.each<[string, string, string, string]>([
    ["plain paths", "/items/b", "/", "/items/b"],
    ["the path left had a trailing slash", "/items/b/", "/", "/items/b"],
    ["the mark has a trailing slash", "/items/b", "/", "/items/b/"],
    ["coming from the root", "/", "/settings", "/"],
    ["coming from a tab of the marked page", "/items/b/runs", "/", "/items/b"],
  ])(
    "focuses the element marked with the screen just left (%s)",
    (_case, before, after, mark) => {
      expect(decideArrivalFocus(before, after, ["/items/c", mark])).toEqual({
        kind: "marked",
        index: 1,
      });
    },
  );

  test.each<[string, string, string]>([
    ["the first path", "/settings/agent", "/settings/agent /settings/mcp"],
    ["a later path", "/settings/mcp", "/settings/agent /settings/mcp"],
  ])(
    "focuses the element marked with several screens when coming from %s",
    (_case, before, mark) => {
      expect(
        decideArrivalFocus(before, "/settings", ["/items/c", mark]),
      ).toEqual({ kind: "marked", index: 1 });
    },
  );

  test("does not take an element marked with several other screens", () => {
    expect(
      decideArrivalFocus("/items/a", "/settings", [
        "/settings/agent /settings/mcp",
      ]),
    ).toEqual({ kind: "heading" });
  });

  test("focuses an element marked for any arrival", () => {
    expect(decideArrivalFocus("/settings", "/", [ANY_ARRIVAL])).toEqual({
      kind: "marked",
      index: 0,
    });
  });

  test("picks the first marked element in document order", () => {
    expect(
      decideArrivalFocus("/items/a", "/", [ANY_ARRIVAL, "/items/a"]),
    ).toEqual({
      kind: "marked",
      index: 0,
    });
  });

  test.each<[string, readonly string[]]>([
    ["nothing marked", []],
    ["marked for another screen", ["/items/b"]],
    ["marked with the root", ["/"]],
    ["marked with a path below", ["/items/a/runs"]],
  ])("falls back to the heading (%s)", (_case, marks) => {
    expect(decideArrivalFocus("/items/a", "/", marks)).toEqual({
      kind: "heading",
    });
  });
});

describe("decideArrivalFocus with a path that only starts the same", () => {
  test("does not take the mark of another screen", () => {
    expect(decideArrivalFocus("/items/ab", "/", ["/items/a"])).toEqual({
      kind: "heading",
    });
  });
});

describe("shouldFocusAfterWait", () => {
  test("focuses when focus is still where it was", () => {
    expect(
      shouldFocusAfterWait({
        startedOn: "link",
        now: "link",
        nowLost: false,
        movedDuringWait: false,
      }),
    ).toBe(true);
  });

  test("focuses when focus was lost", () => {
    expect(
      shouldFocusAfterWait({
        startedOn: "link",
        now: "body",
        nowLost: true,
        movedDuringWait: false,
      }),
    ).toBe(true);
  });

  test("does not focus when focus is now on another element", () => {
    expect(
      shouldFocusAfterWait({
        startedOn: "link",
        now: "palette",
        nowLost: false,
        movedDuringWait: false,
      }),
    ).toBe(false);
  });

  test("does not focus when focus moved during the wait and was then lost", () => {
    expect(
      shouldFocusAfterWait({
        startedOn: "link",
        now: "body",
        nowLost: true,
        movedDuringWait: true,
      }),
    ).toBe(false);
  });
});
