import { describe, expect, test } from "bun:test";

import {
  DONE_CAPPED_TEXT,
  doneListEnd,
  nextDoneLimit,
  parseDoneLimit,
  parseDoneView,
} from "@/client/features/work-items/lib/work-item-views";

describe("parseDoneView", () => {
  test("reads the view of everything", () => {
    expect(parseDoneView("all")).toBe("all");
  });

  test("leaves the default view out of the URL", () => {
    expect(parseDoneView("work")).toBeUndefined();
  });

  // `reviews` は、前にあった選び。しおりから開いても、初めの選びで出す。
  test.each(["other", "reviews", true, 1, undefined])(
    "ignores a view it does not know (%j)",
    (value) => {
      expect(parseDoneView(value)).toBeUndefined();
    },
  );
});

describe("parseDoneLimit", () => {
  test.each([1, 100, 1000])("reads a count within the bounds (%p)", (value) => {
    expect(parseDoneLimit(value)).toBe(value);
  });

  test.each([
    ["missing", undefined],
    ["zero", 0],
    ["negative", -50],
    ["fraction", 50.5],
    ["over the maximum", 1001],
    ["text", "100"],
  ])("ignores a count it cannot use (%s)", (_case, value) => {
    expect(parseDoneLimit(value)).toBeUndefined();
  });
});

describe("nextDoneLimit", () => {
  test.each([
    ["first page", 50, 100],
    ["odd count", 73, 123],
    ["near the maximum", 980, 1000],
  ])("adds one page up to the maximum (%s)", (_case, limit, expected) => {
    expect(nextDoneLimit(limit)).toBe(expected);
  });
});

describe("doneListEnd", () => {
  test.each([
    ["more follow", true, 50, "more"],
    ["more follow just below the maximum", true, 999, "more"],
    ["more follow at the maximum", true, 1000, "capped"],
    ["nothing follows", false, 50, "none"],
    ["nothing follows at the maximum", false, 1000, "none"],
  ] as const)(
    "decides what goes below the list (%s)",
    (_case, hasMore, limit, expected) => {
      expect(doneListEnd(hasMore, limit)).toBe(expected);
    },
  );
});

describe("DONE_CAPPED_TEXT", () => {
  test("names the maximum", () => {
    expect(DONE_CAPPED_TEXT).toBe("表示できるのは新しい1000件までです。");
  });
});
