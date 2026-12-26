import { describe, expect, test } from "bun:test";

import {
  ASSISTANT_LIMITS,
  createAnswerFilter,
  resolveSources,
} from "@/server/domain/assistant";
import {
  JUDGEMENT_SCRATCH_STALE_MARGIN,
  JUDGEMENT_SCRATCH_STALE_MS,
} from "@/server/domain/judgement-scratch";

// 渡した断片ごとに流れた文字と、終わりに流れた文字を並べる。
function streamed(...chunks: readonly string[]): string[] {
  const filter = createAnswerFilter();
  const out = chunks.map((chunk) => filter.push(chunk));
  return [...out, filter.end()];
}

function cut(...chunks: readonly string[]): {
  readonly text: string;
  readonly sources: string;
} {
  const filter = createAnswerFilter();
  const text = chunks.map((chunk) => filter.push(chunk)).join("");
  return { text: text + filter.end(), sources: filter.sources() };
}

describe("createAnswerFilter", () => {
  test("passes the text on as it arrives", () => {
    expect(streamed("はい", "、動い", "ています。")).toEqual([
      "はい",
      "、動い",
      "ています。",
      "",
    ]);
  });

  test("cuts the line of the sources and the empty line before it", () => {
    expect(cut("はい。\n\nSOURCES: guide/setup.md, #21")).toEqual({
      text: "はい。",
      sources: " guide/setup.md, #21",
    });
  });

  test("cuts the line when it arrives in pieces", () => {
    expect(cut("はい。\n", "SO", "URCES", ": #2", "1")).toEqual({
      text: "はい。",
      sources: " #21",
    });
  });

  test("cuts the line when it is decorated", () => {
    expect(cut("はい。\n**SOURCES:** #21")).toEqual({
      text: "はい。",
      sources: "** #21",
    });
  });

  test("holds a line only while it can still become the sources", () => {
    expect(streamed("a\nSO", "S です")).toEqual(["a", "\nSOS です", ""]);
  });

  test("releases a held line that ends early", () => {
    expect(cut("a\nSOURCE\nb").text).toBe("a\nSOURCE\nb");
  });

  test("releases what it still holds at the end", () => {
    expect(streamed("a\nSOUR")).toEqual(["a", "\nSOUR"]);
  });

  test("drops the empty lines at the end", () => {
    expect(cut("a\n\n").text).toBe("a");
  });

  test("keeps the empty lines between paragraphs", () => {
    expect(cut("a\n\nb").text).toBe("a\n\nb");
  });

  test("keeps the text after the line of the sources", () => {
    expect(cut("a\nSOURCES: #1\nb").text).toBe("a\nb");
  });

  test("keeps the last line of the sources", () => {
    expect(cut("SOURCES: #1\nSOURCES: #2").sources).toBe(" #2");
  });

  test("keeps the mark in the middle of a line", () => {
    expect(cut("a SOURCES: b").text).toBe("a SOURCES: b");
  });
});

const GUIDE = [
  {
    name: "auto-run",
    markdown:
      "# 自動進行\n\n## `始まらない` とき\n\n### 上限\n\n## 入れる、止める",
  },
  { name: "setup", markdown: "# 入れる" },
];

function sourcesOf(line: string) {
  return resolveSources(line, GUIDE, (number) =>
    number === 21 ? { id: "item-21", title: "検索" } : undefined,
  );
}

const ITEM = {
  type: "work_item",
  number: 21,
  id: "item-21",
  title: "検索",
} as const;

describe("resolveSources", () => {
  test("links the page, the heading and the work item that exist", () => {
    expect(sourcesOf(" guide/auto-run.md#上限, #21")).toEqual([
      { type: "doc", page: "auto-run", heading: "上限" },
      ITEM,
    ]);
  });

  test("finds a work item written as the screen shows it", () => {
    expect(sourcesOf("AFK-21")).toEqual([ITEM]);
  });

  test("finds a heading that is written as its text", () => {
    expect(sourcesOf("guide/auto-run.md#始まらない とき")).toEqual([
      { type: "doc", page: "auto-run", heading: "始まらない-とき" },
    ]);
  });

  test.each([
    ["guide/auto-run.md#入れる、止める, #21"],
    ["guide/auto-run.md#入れる、止める, AFK-21"],
    ["AFK-21、guide/auto-run.md#入れる、止める"],
    ["#21、guide/auto-run.md#入れる、止める"],
    ["`guide/auto-run.md#入れる、止める`、**#21**"],
  ])("keeps a heading that holds the separator whole (%s)", (line) => {
    expect(sourcesOf(line)).toContainEqual({
      type: "doc",
      page: "auto-run",
      heading: "入れる止める",
    });
  });

  test.each([
    ["a heading that does not exist", "guide/auto-run.md#ない"],
    ["the title of the page", "guide/auto-run.md#自動進行"],
    ["no heading", "docs/guide/auto-run.md"],
  ])("links the whole page for %s", (_case, line) => {
    expect(sourcesOf(line)).toEqual([
      { type: "doc", page: "auto-run", heading: null },
    ]);
  });

  test.each([
    ["a page that does not exist", "guide/none.md"],
    ["a work item that does not exist", "#22"],
    ["a document that the screen does not show", "reference/cli.md#cli"],
    ["a path that climbs", "guide/../reference/cli.md"],
    ["a URL", "https://example.com/guide/setup.md"],
    ["nothing", ""],
  ])("drops %s", (_case, line) => {
    expect(sourcesOf(line)).toEqual([]);
  });

  test("reads references that are decorated or separated in Japanese", () => {
    expect(sourcesOf("** `#21`、`guide/setup.md`")).toEqual([
      ITEM,
      { type: "doc", page: "setup", heading: null },
    ]);
  });

  test("names a source once", () => {
    expect(sourcesOf("#21, #21")).toEqual([ITEM]);
  });

  test("stops at the limit", () => {
    const line = Array.from({ length: 9 }, (_, index) => `#${index}`).join();

    expect(
      resolveSources(line, [], (number) => ({ id: `${number}`, title: "" })),
    ).toHaveLength(ASSISTANT_LIMITS.sources);
  });
});

describe("ASSISTANT_LIMITS and the stale bound of the scratch folders", () => {
  test("keeps the time limit within the margin of the stale bound", () => {
    expect(
      ASSISTANT_LIMITS.timeoutMs * JUDGEMENT_SCRATCH_STALE_MARGIN,
    ).toBeLessThanOrEqual(JUDGEMENT_SCRATCH_STALE_MS);
  });
});
