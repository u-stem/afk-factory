import { describe, expect, test } from "bun:test";

import {
  createWorkItemSearch,
  matchesSearch,
  rankSearchResults,
  SEARCH_RESULT_LIMIT,
} from "@/client/features/work-items/lib/work-item-search";

function item(id: string, number: number, title = `Title ${id}`) {
  return { id, number, title };
}

function ids(items: readonly { readonly id: string }[]): string[] {
  return items.map((found) => found.id);
}

describe("matchesSearch", () => {
  const ITEM = item("a", 143, "Add CSV export to the 注文 screen");

  test.each([
    "csv",
    "EXPORT",
    "注文",
    "export add",
    "注文　csv",
    "143",
    "#143",
    "AFK-143",
    "afk-14",
    "14",
    "#1",
    "＃１４３",
    "143 csv",
  ])("finds the item by %s", (query) => {
    expect(matchesSearch(ITEM, query)).toBe(true);
  });

  test.each(["pdf", "csv pdf", "43", "#43", "1430", "#144"])(
    "does not find the item by %s",
    (query) => {
      expect(matchesSearch(ITEM, query)).toBe(false);
    },
  );

  test("finds a number written in the title", () => {
    expect(matchesSearch(item("a", 5, "acme/web#77 のレビュー"), "#77")).toBe(
      true,
    );
  });

  // サーバーの SQLite は、半角の英字だけを同じとみなすので、画面も揃える。
  test("does not fold the case of full-width letters", () => {
    expect(matchesSearch(item("a", 1, "ＡＰＩ"), "ａｐｉ")).toBe(false);
  });
});

describe("rankSearchResults", () => {
  test("has nothing for an empty query", () => {
    expect(
      rankSearchResults(" ", { unfinished: [item("a", 1)], finished: [] }),
    ).toEqual([]);
  });

  test("puts unfinished items in their order before finished ones", () => {
    const found = rankSearchResults("title", {
      unfinished: [item("b", 2), item("a", 1)],
      finished: [item("d", 4), item("c", 3)],
    });

    expect(ids(found)).toEqual(["b", "a", "d", "c"]);
  });

  test("puts the item with exactly that number first, even when finished", () => {
    const found = rankSearchResults("#14", {
      unfinished: [item("long", 140)],
      finished: [item("newer", 141), item("exact", 14)],
    });

    expect(ids(found)).toEqual(["exact", "long", "newer"]);
  });

  test("lists an item that finished between the two reads once", () => {
    const found = rankSearchResults("title", {
      unfinished: [item("a", 1)],
      finished: [item("a", 1)],
    });

    expect(ids(found)).toEqual(["a"]);
  });

  test("returns no more than the limit", () => {
    const unfinished = Array.from(
      { length: SEARCH_RESULT_LIMIT + 1 },
      (_, index) => item(`i${index}`, index + 1),
    );

    expect(
      rankSearchResults("title", { unfinished, finished: [] }),
    ).toHaveLength(SEARCH_RESULT_LIMIT);
  });
});

describe("createWorkItemSearch", () => {
  function setUp() {
    const reads: unknown[] = [];
    const signal = new AbortController().signal;
    const search = createWorkItemSearch({
      unfinished: async (given) => {
        reads.push(["unfinished", given === signal]);
        return [item("open", 1, "csv export")];
      },
      finished: async (query, given) => {
        reads.push(["finished", query, given === signal]);
        return [item("closed", 2, "csv import")];
      },
    });
    return { search, signal, reads };
  }

  test("reads both lists with the signal, asking the server for the words", async () => {
    const { search, signal, reads } = setUp();

    await search("csv", signal);

    expect(reads).toEqual([
      ["unfinished", true],
      ["finished", { limit: SEARCH_RESULT_LIMIT, search: "csv" }, true],
    ]);
  });

  test("sends no more than the server accepts", async () => {
    const { search, signal, reads } = setUp();

    await search("a".repeat(201), signal);

    expect(reads[1]).toEqual([
      "finished",
      { limit: SEARCH_RESULT_LIMIT, search: "a".repeat(200) },
      true,
    ]);
  });

  test("narrows the answer by the words typed since", async () => {
    const { search, signal } = setUp();

    const match = await search("csv", signal);

    expect(ids(match("csv imp"))).toEqual(["closed"]);
  });
});
