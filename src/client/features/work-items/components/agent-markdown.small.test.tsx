import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { AgentMarkdown } from "@/client/features/work-items/components/agent-markdown";

function render(source: string): string {
  return renderToStaticMarkup(<AgentMarkdown source={source} />);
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

  test("sets the lead one size larger than the body", () => {
    const html = renderToStaticMarkup(
      <AgentMarkdown source="text" size="lead" />,
    );

    expect(html).toContain("text-[17px]/relaxed");
  });

  test("sets an item of a list without the pretty wrapping", () => {
    const html = renderToStaticMarkup(
      <AgentMarkdown source="text" size="item" />,
    );

    expect(html).not.toContain("text-pretty");
  });

  test("sets the body at the size of the description", () => {
    expect(render("text")).toContain("text-[15px]/relaxed");
  });
});

describe("AgentMarkdown with a deep nesting", () => {
  test("renders a quote nested 7999 levels without running out of stack", () => {
    expect(readText(`${">".repeat(7999)}a`)).toContain("a");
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
