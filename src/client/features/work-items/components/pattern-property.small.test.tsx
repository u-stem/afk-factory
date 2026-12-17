import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { PatternProperty } from "@/client/features/work-items/components/pattern-property";

type Item = Parameters<typeof PatternProperty>[0]["item"];

const CHOSEN: Item = {
  kind: "feature",
  pattern: "requirements_first",
  patternChosenBy: "factory",
  patternReason: "完了の条件が書かれていません",
};

function html(overrides: Partial<Item> = {}): string {
  return renderToStaticMarkup(
    <PatternProperty item={{ ...CHOSEN, ...overrides }} />,
  );
}

function textOf(fragment: string): string {
  return fragment.replace(/<[^>]*>/g, "");
}

describe("PatternProperty", () => {
  test("shows the documents that the pattern writes first", () => {
    expect(textOf(html())).toContain("要件");
  });

  test("says under the value that the factory chose it, with the reason", () => {
    expect(textOf(html())).toContain(
      "ファクトリーが選びました: 完了の条件が書かれていません",
    );
  });

  test("says the stop without commits when the factory gave no reason", () => {
    expect(textOf(html({ patternReason: null }))).toContain(
      "ファクトリーが選びました: 前の実行がコミットなしで止まったため",
    );
  });

  test("writes the reason in a muted colour", () => {
    expect(html()).toMatch(/<p class="[^"]*text-muted-foreground[^"]*">/);
  });

  test("puts the note in a cell of its own that spans the column", () => {
    expect(html()).toMatch(
      /@3xl:col-span-2[^>]*><div[^>]*><p class="[^"]*text-muted-foreground/,
    );
  });

  test("shows a pattern that a human chose as it looks without the note", () => {
    expect(textOf(html({ patternChosenBy: "human" }))).not.toContain(
      "ファクトリーが",
    );
  });

  test("escapes the markup in the reason so that it stays text", () => {
    expect(
      html({ patternReason: '<img src="x" onerror="alert(1)">' }),
    ).not.toContain("<img");
  });

  test("keeps the characters of the reason as they are", () => {
    expect(
      textOf(html({ patternReason: "**bold** [link](http://example.com)" })),
    ).toContain("**bold** [link](http://example.com)");
  });

  test("shows no row when the factory chose the default pattern", () => {
    expect(html({ pattern: null })).toBe("");
  });

  test("shows no row for an item that has no pattern chosen", () => {
    expect(html({ pattern: null, patternChosenBy: null })).toBe("");
  });
});
