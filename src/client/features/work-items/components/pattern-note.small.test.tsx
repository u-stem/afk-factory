import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { PatternNote } from "@/client/features/work-items/components/pattern-note";

function html(note: string): string {
  return renderToStaticMarkup(<PatternNote note={note} />);
}

function textOf(fragment: string): string {
  return fragment.replace(/<[^>]*>/g, "");
}

describe("PatternNote", () => {
  test("writes the sentence", () => {
    expect(textOf(html("ファクトリーが選びました: 理由"))).toBe(
      "ファクトリーが選びました: 理由",
    );
  });

  test("writes the sentence in a muted colour", () => {
    expect(html("文")).toMatch(/<p class="[^"]*text-muted-foreground/);
  });

  test("escapes the markup in the reason so that it stays text", () => {
    expect(html('<img src="x" onerror="alert(1)">')).not.toContain("<img");
  });

  test("keeps the characters of the reason as they are", () => {
    expect(textOf(html("**bold** [link](http://example.com)"))).toBe(
      "**bold** [link](http://example.com)",
    );
  });

  test("lets a long word wrap inside the column", () => {
    expect(html("a".repeat(200))).toContain("[overflow-wrap:anywhere]");
  });
});
