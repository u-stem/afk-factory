import { describe, expect, test } from "bun:test";

import {
  type HistoryEntry,
  linkPreviousScreen,
  resolveBackTarget,
  type ScreenLink,
} from "@/client/lib/back-target";

const LIST: HistoryEntry = { key: "list", index: 0, href: "/" };
const DETAIL: HistoryEntry = { key: "detail", index: 1, href: "/items/a" };
const SETTINGS: ScreenLink = { title: "設定", href: "/settings" };
const WORK_ITEMS: ScreenLink = { title: "作業項目", href: "/" };

describe("linkPreviousScreen", () => {
  test("links the next entry to the screen being left", () => {
    expect(linkPreviousScreen(LIST, DETAIL, "作業項目", undefined)).toEqual({
      key: "detail",
      previous: { title: "作業項目", href: "/" },
    });
  });

  test("unlinks the next entry when the screen being left has no name yet", () => {
    expect(linkPreviousScreen(LIST, DETAIL, undefined, undefined)).toEqual({
      key: "detail",
      previous: undefined,
    });
  });

  test("carries the previous screen over to a replacing entry", () => {
    const replacing: HistoryEntry = { key: "list-again", index: 1, href: "/" };
    expect(
      linkPreviousScreen(DETAIL, replacing, "ログインを直す", SETTINGS),
    ).toEqual({ key: "list-again", previous: SETTINGS });
  });

  test.each<[string, HistoryEntry | undefined, HistoryEntry]>([
    ["first load", undefined, LIST],
    ["same entry", DETAIL, DETAIL],
    ["going back", DETAIL, LIST],
    ["jumping ahead", LIST, { key: "far", index: 2, href: "/settings" }],
    [
      "entry without a key",
      LIST,
      { key: undefined, index: 1, href: "/items/a#note" },
    ],
  ])("changes nothing (%s)", (_case, from, to) => {
    expect(linkPreviousScreen(from, to, "作業項目", SETTINGS)).toBeUndefined();
  });
});

describe("resolveBackTarget", () => {
  test("goes back through history to a known previous screen", () => {
    expect(resolveBackTarget(SETTINGS, WORK_ITEMS)).toEqual({
      title: "設定",
      href: "/settings",
      viaHistory: true,
    });
  });

  test("moves up to the parent when the previous screen is unknown", () => {
    expect(resolveBackTarget(undefined, WORK_ITEMS)).toEqual({
      title: "作業項目",
      href: "/",
      viaHistory: false,
    });
  });
});
