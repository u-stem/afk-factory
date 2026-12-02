import { describe, expect, test } from "bun:test";

import { decideArrivalFocus } from "@/client/lib/arrival-focus";

describe("decideArrivalFocus", () => {
  test.each<[string, string | undefined, string | undefined]>([
    ["first resolution", undefined, "/"],
    ["same path", "/", "/"],
  ])("keeps focus where it is (%s)", (_case, before, after) => {
    expect(decideArrivalFocus(before, after, ["/items/a"])).toEqual({
      kind: "keep",
    });
  });

  test("focuses the element marked with the screen just left", () => {
    expect(
      decideArrivalFocus("/items/b", "/", ["/items/a", "/items/b"]),
    ).toEqual({ kind: "marked", index: 1 });
  });

  test("focuses an element marked for any arrival", () => {
    expect(decideArrivalFocus("/settings", "/", [""])).toEqual({
      kind: "marked",
      index: 0,
    });
  });

  test("picks the first marked element in document order", () => {
    expect(decideArrivalFocus("/items/a", "/", ["", "/items/a"])).toEqual({
      kind: "marked",
      index: 0,
    });
  });

  test.each<[string, readonly string[]]>([
    ["nothing marked", []],
    ["marked for another screen", ["/items/b"]],
  ])("falls back to the heading (%s)", (_case, marks) => {
    expect(decideArrivalFocus("/items/a", "/", marks)).toEqual({
      kind: "heading",
    });
  });
});
