import { describe, expect, test } from "bun:test";

import {
  isListPath,
  isListViewPath,
  listPath,
  listViewOfStatus,
  parseListPath,
  staysOnList,
} from "@/client/lib/list-paths";

const PRODUCT = "/products/p-1";

describe("listPath", () => {
  test.each([
    ["open", "", "/"],
    ["history", "", "/history"],
    ["open", PRODUCT, PRODUCT],
    ["history", PRODUCT, `${PRODUCT}/history`],
  ] as const)("makes the path of the %s view under %p", (view, base, path) => {
    expect(listPath(view, base)).toBe(path);
  });
});

describe("listViewOfStatus", () => {
  test.each([
    ["done", "history"],
    ["canceled", "history"],
    ["todo", "open"],
    ["in_review", "open"],
  ] as const)("finds a %s item in the %s view", (status, view) => {
    expect(listViewOfStatus(status)).toBe(view);
  });
});

describe("isListViewPath", () => {
  test.each([
    ["/", ""],
    ["/history", ""],
    ["/history/", ""],
    [PRODUCT, PRODUCT],
    [`${PRODUCT}/`, PRODUCT],
    [`${PRODUCT}/history`, PRODUCT],
  ])("takes %s as a view of %p", (pathname, base) => {
    expect(isListViewPath(pathname, base)).toBe(true);
  });

  test.each([
    ["/stats", ""],
    [PRODUCT, ""],
    [`${PRODUCT}/settings`, PRODUCT],
    ["/products/p-2", PRODUCT],
    ["/", PRODUCT],
  ])("does not take %s as a view of %p", (pathname, base) => {
    expect(isListViewPath(pathname, base)).toBe(false);
  });
});

describe("staysOnList", () => {
  test("stays when the list is open and nothing else is loading", () => {
    expect(staysOnList("/", "/", "")).toBe(true);
  });

  test.each([
    ["the history is open", "/history", "/history"],
    ["another screen is loading", "/", "/stats"],
    ["nothing is open yet", undefined, "/"],
  ])("moves when %s", (_case, resolved, target) => {
    expect(staysOnList(resolved, target, "")).toBe(false);
  });
});

describe("parseListPath", () => {
  test.each([
    ["/", { productId: undefined, view: "open" }],
    ["/history", { productId: undefined, view: "history" }],
    [PRODUCT, { productId: "p-1", view: "open" }],
    [`${PRODUCT}/history/`, { productId: "p-1", view: "history" }],
  ] as const)("reads %s", (pathname, expected) => {
    expect(parseListPath(pathname)).toEqual(expected);
  });

  test.each([["/stats"], [`${PRODUCT}/settings`], ["/items/i-1"]])(
    "reads nothing from %s",
    (pathname) => {
      expect(parseListPath(pathname)).toBeUndefined();
    },
  );
});

test("knows the paths of the lists", () => {
  expect(
    ["/", "/history", PRODUCT, "/settings", "/items/i-1"].filter(isListPath),
  ).toEqual(["/", "/history", PRODUCT]);
});
