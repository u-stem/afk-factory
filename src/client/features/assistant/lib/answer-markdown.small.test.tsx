import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";

import { ANSWER_MARKDOWN_OPTIONS } from "@/client/features/assistant/lib/answer-markdown";

function render(source: string): string {
  return renderToStaticMarkup(
    <Markdown {...ANSWER_MARKDOWN_OPTIONS}>{source}</Markdown>,
  );
}

// 文節の切れ目の印(`span` と `wbr`)を除いた、読む文字。
function readText(source: string): string {
  return render(source).replaceAll(/<[^>]*>/g, "");
}

describe("the Markdown of an answer", () => {
  test.each([
    ["a docs page", "[CLI](/docs/cli)", 'href="/docs/cli"'],
    ["a file of the guide", "[CLI](./cli.md)", 'href="/docs/cli"'],
    ["a work item", "[#1](/items/ab-1)", 'href="/items/ab-1"'],
  ])("keeps a link to %s", (_case, source, href) => {
    expect(render(source)).toContain(href);
  });

  test.each([
    ["another site", "[text](https://example.com/a)"],
    ["a bare url", "see https://example.com/a"],
    ["a javascript url", "[click](javascript:alert(1))"],
    ["another screen", "[page](/settings)"],
    ["a raw anchor", '<a href="https://example.com/a">x</a>'],
  ])("renders no anchor for %s", (_case, source) => {
    expect(render(source)).not.toMatch(/<a[\s>]/);
  });

  test("shows the destination of a link that cannot be pressed", () => {
    expect(readText("[text](https://example.com/a)")).toContain(
      "text (https://example.com/a)",
    );
  });

  test("shows no image", () => {
    expect(render("![alt](https://example.com/a.png)")).not.toContain("<img");
  });
});
