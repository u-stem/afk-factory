import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { AgentMarkdown } from "@/client/features/work-items/components/agent-markdown";

function render(source: string): string {
  return renderToStaticMarkup(
    <AgentMarkdown source={source} headingBase={4} />,
  );
}

// 文節の切れ目の印(`span` と `wbr`)を除いた、読む文字。
function readText(source: string): string {
  return render(source).replaceAll(/<[^>]*>/g, "");
}

describe("AgentMarkdown links", () => {
  test.each([
    ["inline link", "[text](https://example.com/a)"],
    ["angle autolink", "<https://example.com/a>"],
    ["bare url", "see https://example.com/a for details"],
    ["www autolink", "see www.example.com for details"],
    ["email autolink", "write to someone@example.com"],
    ["reference link", "[text][ref]\n\n[ref]: https://example.com/a"],
    ["javascript url", "[click](javascript:alert(1))"],
    ["relative url", "[page](/items/1)"],
    ["link around emphasis", "[**bold**](https://example.com/a)"],
    ["raw anchor", '<a href="https://example.com/a">x</a>'],
  ])("renders no anchor (%s)", (_case, source) => {
    expect(render(source)).not.toMatch(/<a[\s>]/);
  });

  test.each([
    ["inline link", "[text](https://example.com/a)"],
    ["angle autolink", "<https://example.com/a>"],
    ["javascript url", "[click](javascript:alert(1))"],
    ["reference link", "[text][ref]\n\n[ref]: https://example.com/a"],
  ])("renders no href attribute (%s)", (_case, source) => {
    expect(render(source)).not.toContain("href=");
  });

  test("prints the text and the address of an inline link", () => {
    expect(readText("[text](https://example.com/a)")).toContain(
      "text (https://example.com/a)",
    );
  });

  test("prints the address of an autolink once", () => {
    expect(readText("<https://example.com/a>")).toBe("https://example.com/a");
  });

  test("prints a www autolink as it was written", () => {
    expect(readText("see www.example.com now")).toBe("see www.example.com now");
  });

  test("prints a javascript address as text", () => {
    expect(readText("[click](javascript:alert(1))")).toContain(
      "(javascript:alert(1))",
    );
  });
});

describe("AgentMarkdown images and html", () => {
  test.each([
    ["inline image", "![alt](https://example.com/a.png)"],
    ["reference image", "![alt][ref]\n\n[ref]: https://example.com/a.png"],
    ["raw image", '<img src="https://example.com/a.png">'],
  ])("renders no image (%s)", (_case, source) => {
    expect(render(source)).not.toMatch(/<img[\s>]/);
  });

  test("does not print the alternative text of an image", () => {
    expect(render("![secret alt](https://example.com/a.png)")).not.toContain(
      "secret alt",
    );
  });

  test("prints raw html as text", () => {
    expect(render("<b>x</b>")).toContain("&lt;b&gt;x&lt;/b&gt;");
  });

  test("does not run a script", () => {
    expect(render("<script>alert(1)</script>")).not.toContain("<script");
  });
});

// セルの中でも、リンク、画像、生の HTML は、本文と同じに扱う。
const TABLE_WITH_UNSAFE_CELLS = [
  "| link | autolink | image | html |",
  "| - | - | - | - |",
  "| [text](https://example.com/a) | <https://example.com/b> | ![hidden alt](https://example.com/c.png) | <b>x</b> |",
].join("\n");

describe("AgentMarkdown tables", () => {
  test("renders no anchor in a cell", () => {
    expect(render(TABLE_WITH_UNSAFE_CELLS)).not.toMatch(/<a[\s>]/);
  });

  test("renders no href attribute in a cell", () => {
    expect(render(TABLE_WITH_UNSAFE_CELLS)).not.toContain("href=");
  });

  test("prints the text and the address of a link in a cell", () => {
    expect(readText(TABLE_WITH_UNSAFE_CELLS)).toContain(
      "text (https://example.com/a)",
    );
  });

  test("prints an autolink in a cell as text", () => {
    expect(readText(TABLE_WITH_UNSAFE_CELLS)).toContain(
      "https://example.com/b",
    );
  });

  test("renders no image in a cell", () => {
    expect(render(TABLE_WITH_UNSAFE_CELLS)).not.toMatch(/<img[\s>]/);
  });

  test("does not print the alternative text of an image in a cell", () => {
    expect(render(TABLE_WITH_UNSAFE_CELLS)).not.toContain("hidden alt");
  });

  test("prints raw html in a cell as text", () => {
    expect(render(TABLE_WITH_UNSAFE_CELLS)).toContain("&lt;b&gt;x&lt;/b&gt;");
  });

  test("does not render raw html in a cell as an element", () => {
    expect(render(TABLE_WITH_UNSAFE_CELLS)).not.toContain("<b>");
  });
});

describe("AgentMarkdown headings", () => {
  test("moves a top-level heading below the heading of a finding", () => {
    expect(render("# Title")).toContain("<h4");
  });

  test("never renders a heading above the level of a finding title", () => {
    expect(render("# a\n\n## b\n\n### c")).not.toMatch(/<h[1-3][\s>]/);
  });
});

describe("AgentMarkdown body", () => {
  test("keeps a line break inside a paragraph", () => {
    expect(render("one\ntwo")).toContain("<br");
  });

  test("renders a fenced code block", () => {
    expect(render("```ts\nconst a = 1;\n```")).toContain("<pre>");
  });

  test("marks a finished task", () => {
    expect(render("- [x] done")).toContain("済み、");
  });

  test("marks an unfinished task", () => {
    expect(render("- [ ] todo")).toContain("未完了、");
  });

  test("scrolls a table sideways inside its own box", () => {
    expect(render("| a | b |\n| - | - |\n| 1 | 2 |")).toContain(
      "overflow-x-auto",
    );
  });

  test("gives the scrolling box of a table no role while it is drawn", () => {
    expect(render("| a | b |\n| - | - |\n| 1 | 2 |")).not.toMatch(
      /role=|aria-label=|tabindex=/,
    );
  });

  test("keeps the right alignment of a column", () => {
    expect(render("| a | b |\n| :- | -: |\n| 1 | 2 |")).toContain(
      "text-align:right",
    );
  });

  test("sets an item of a list without the pretty wrapping", () => {
    const html = renderToStaticMarkup(
      <AgentMarkdown source="text" headingBase={3} size="item" />,
    );

    expect(html).not.toContain("text-pretty");
  });

  test("sets the body at the size of the description", () => {
    expect(render("text")).toContain("text-[15px]/relaxed");
  });

  test("sets a card at the size of the text in the card", () => {
    const html = renderToStaticMarkup(
      <AgentMarkdown source="text" headingBase={4} size="card" />,
    );

    expect(html).toContain("text-[13px]/relaxed");
  });
});

describe("AgentMarkdown with a deep nesting", () => {
  // 深さの上限(`MAX_TREE_DEPTH`)を外すと、2000段から3000段でスタックがあふれる(先に流れたテストで変わる)。余裕を見て、4000段で確かめる。
  // 時間のほとんどは、Markdown の読み取り(micromark)で、深さの2乗で延びる。必要より深くしない。
  test("renders a quote nested 4000 levels without running out of stack", () => {
    expect(readText(`${">".repeat(4000)}a`)).toContain("a");
  });

  test("renders a list nested a hundred levels", () => {
    const source = Array.from(
      { length: 100 },
      (_, level) => `${"  ".repeat(level)}- item ${level}`,
    ).join("\n");

    expect(readText(source)).toContain("item 99");
  });

  test("keeps no link in the levels below the limit", () => {
    const source = `${">".repeat(80)} [x](https://example.com/a)`;

    expect(render(source)).not.toMatch(/<a[\s>]/);
  });
});

describe("AgentMarkdown footnotes", () => {
  const SOURCE = "It is the cache.[^1]\n\n[^1]: The key is never set.";

  test("prints the reference as it was written", () => {
    expect(readText(SOURCE)).toContain("It is the cache.[^1]");
  });

  test("prints the note as a paragraph that starts with its label", () => {
    expect(readText(SOURCE)).toContain("[^1]: The key is never set.");
  });

  test("prints no address of a footnote", () => {
    expect(readText(SOURCE)).not.toContain("user-content");
  });

  test("makes no section of footnotes", () => {
    expect(render(SOURCE)).not.toContain("data-footnotes");
  });

  test("makes no id, so that two reports with a note do not share one", () => {
    expect(render(SOURCE)).not.toContain("id=");
  });

  test("makes no link", () => {
    expect(render(SOURCE)).not.toMatch(/<a[\s>]/);
  });

  test("keeps a note that has several paragraphs", () => {
    expect(readText("x[^a]\n\n[^a]: first\n\n    second")).toContain("second");
  });

  test("leaves a bracket that is not a reference as it is", () => {
    expect(readText("an array like a[^1] alone")).toContain("a[^1]");
  });
});

describe("AgentMarkdown links that point into the page", () => {
  test("prints no address for a link to an anchor", () => {
    expect(readText("[jump](#section)")).toBe("jump");
  });
});

describe("AgentMarkdown headings", () => {
  function levels(source: string, headingBase: 2 | 3 | 4): string[] {
    return [
      ...renderToStaticMarkup(
        <AgentMarkdown source={source} headingBase={headingBase} />,
      ).matchAll(/<h([1-6])[\s>]/g),
    ].map((match) => `h${match[1]}`);
  }

  test("starts a text under the page heading at h2", () => {
    expect(levels("# a\n\n## b", 2)).toEqual(["h2", "h3"]);
  });

  test("never makes an h1, which the page heading already is", () => {
    expect(levels("# a\n\n## b\n\n### c", 2)).not.toContain("h1");
  });

  test("starts a text under a section heading at h3", () => {
    expect(levels("# a", 3)).toEqual(["h3"]);
  });

  test("starts a text under the title of a finding at h4", () => {
    expect(levels("# a", 4)).toEqual(["h4"]);
  });

  test("does not jump over a level when the text starts with a deeper heading", () => {
    expect(levels("### a\n\n##### b", 2)).toEqual(["h2", "h3"]);
  });
});
