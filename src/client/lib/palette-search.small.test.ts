import { describe, expect, test } from "bun:test";

import {
  docValue,
  paletteFilter,
  paletteSearchView,
  workItemValue,
} from "@/client/lib/palette-search";

describe("paletteFilter", () => {
  test("keeps a work item whatever was typed", () => {
    expect(paletteFilter(workItemValue("a"), "統計")).toBeGreaterThan(0);
  });

  test("ranks a work item below a matching command", () => {
    expect(paletteFilter(workItemValue("a"), "統計")).toBeLessThan(
      paletteFilter("統計の画面", "統"),
    );
  });

  test("keeps a docs page whatever was typed", () => {
    expect(paletteFilter(docValue("cli", undefined), "統計")).toBeGreaterThan(
      0,
    );
  });

  test("ranks a docs heading below a matching command", () => {
    expect(paletteFilter(docValue("cli", "入れる"), "統計")).toBeLessThan(
      paletteFilter("統計の画面", "統"),
    );
  });

  test("ranks a docs heading above a work item", () => {
    expect(paletteFilter(docValue("cli", "入れる"), "統計")).toBeGreaterThan(
      paletteFilter(workItemValue("a"), "統計"),
    );
  });

  test("leaves a command that does not match out", () => {
    expect(paletteFilter("設定", "統計")).toBe(0);
  });

  test("matches a command by its keywords", () => {
    expect(paletteFilter("設定", "settings", ["settings"])).toBeGreaterThan(0);
  });
});

describe("paletteSearchView", () => {
  const match = (query: string) =>
    ["ab", "ac"].filter((i) => i.includes(query));

  test("shows nothing before anything is typed", () => {
    expect(paletteSearchView("", { query: "a", match })).toEqual({
      items: [],
      pending: false,
      failed: false,
    });
  });

  test("waits for the first answer", () => {
    expect(paletteSearchView("a", undefined)).toEqual({
      items: [],
      pending: true,
      failed: false,
    });
  });

  test("shows the answer to the typed words", () => {
    expect(paletteSearchView("a", { query: "a", match })).toEqual({
      items: ["ab", "ac"],
      pending: false,
      failed: false,
    });
  });

  test("narrows the last answer while the next one is on its way", () => {
    expect(paletteSearchView("ab", { query: "a", match })).toEqual({
      items: ["ab"],
      pending: true,
      failed: false,
    });
  });

  test("tells that the search failed", () => {
    expect(paletteSearchView("a", { query: "a", match: null })).toEqual({
      items: [],
      pending: false,
      failed: true,
    });
  });
});
