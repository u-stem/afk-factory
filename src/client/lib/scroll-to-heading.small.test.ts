import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { scrollToHeading } from "@/client/lib/scroll-to-heading";

type Call = readonly [string, ...unknown[]];

// 見出しの代わり。呼ばれた操作を、呼ばれた順に残す。
function fakeHeading(calls: Call[]) {
  return {
    scrollIntoView: (options: unknown) => {
      calls.push(["scrollIntoView", options]);
    },
    focus: (options: unknown) => {
      calls.push(["focus", options]);
    },
  };
}

describe("scrollToHeading", () => {
  let calls: Call[] = [];
  let requested: string[] = [];

  // `document` を持たない環境で動かす前提。`id` が "heading" の見出しだけがある文書を据える。
  beforeEach(() => {
    calls = [];
    requested = [];
    Object.defineProperty(globalThis, "document", {
      value: {
        getElementById: (id: string) => {
          requested.push(id);
          return id === "heading" ? fakeHeading(calls) : null;
        },
      },
      configurable: true,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "document");
  });

  test("looks the heading up by its id", () => {
    scrollToHeading("heading", true);

    expect(requested).toEqual(["heading"]);
  });

  test("reports that the heading was found", () => {
    expect(scrollToHeading("heading", true)).toBe(true);
  });

  test("reports that the heading was not found", () => {
    expect(scrollToHeading("missing", true)).toBe(false);
  });

  test("does nothing when the heading is not found", () => {
    scrollToHeading("missing", true);

    expect(calls).toEqual([]);
  });

  test("scrolls smoothly to the top of the heading", () => {
    scrollToHeading("heading", true);

    expect(calls[0]).toEqual([
      "scrollIntoView",
      { behavior: "smooth", block: "start" },
    ]);
  });

  test("arrives at once when the motion is to be reduced", () => {
    scrollToHeading("heading", false);

    expect(calls[0]).toEqual([
      "scrollIntoView",
      { behavior: "instant", block: "start" },
    ]);
  });

  test("moves the focus to the heading without scrolling again, after the scroll starts", () => {
    scrollToHeading("heading", true);

    expect(calls[1]).toEqual(["focus", { preventScroll: true }]);
  });
});
