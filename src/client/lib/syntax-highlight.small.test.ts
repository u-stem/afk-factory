import { describe, expect, test } from "bun:test";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";

import type { HastNode } from "@/client/lib/phrase-breaks";
import {
  highlightCodeBlocks,
  MARKDOWN_HIGHLIGHT_MAX_CHARS,
  rehypeSyntaxHighlight,
} from "@/client/lib/syntax-highlight";

function element(
  tagName: string,
  properties: Record<string, unknown>,
  ...children: HastNode[]
): HastNode {
  return { type: "element", tagName, properties, children };
}

function text(value: string): HastNode {
  return { type: "text", value };
}

function root(...children: HastNode[]): HastNode {
  return { type: "root", children };
}

// remark-rehype が作る、言語つきの囲みコードの形。
function block(language: string, source: string): HastNode {
  return element(
    "pre",
    {},
    element("code", { className: [`language-${language}`] }, text(source)),
  );
}

// 木の中のすべての class を集める。
function classesOf(node: HastNode): string[] {
  const own = node.properties?.className;
  const names = Array.isArray(own) ? own.map(String) : [];
  return [...names, ...(node.children ?? []).flatMap(classesOf)];
}

function highlight(tree: HastNode): HastNode {
  return rehypeSyntaxHighlight()(tree);
}

describe("rehypeSyntaxHighlight", () => {
  test.each([
    ["json", `{"a": 1}`, "hljs-attr"],
    ["jsonc", `{"a": 1}`, "hljs-attr"],
    ["bash", `echo "hi"`, "hljs-string"],
    ["sh", `echo "hi"`, "hljs-string"],
    ["zsh", `echo "hi"`, "hljs-string"],
    ["typescript", "const x: number = 1;", "hljs-keyword"],
    ["ts", "const x: number = 1;", "hljs-keyword"],
    ["tsx", "const x: number = 1;", "hljs-keyword"],
    ["javascript", "const x = 1;", "hljs-keyword"],
    ["js", "const x = 1;", "hljs-keyword"],
    ["jsx", "const x = 1;", "hljs-keyword"],
    ["yaml", "a: 1", "hljs-attr"],
    ["yml", "a: 1", "hljs-attr"],
    ["diff", "+added\n-removed", "hljs-addition"],
    ["patch", "+added\n-removed", "hljs-deletion"],
    ["markdown", "# Title", "hljs-section"],
    ["md", "# Title", "hljs-section"],
    ["sql", "SELECT 1;", "hljs-keyword"],
    ["mysql", "SELECT 1;", "hljs-keyword"],
    ["mariadb", "SELECT 1;", "hljs-keyword"],
    ["postgres", "SELECT 1;", "hljs-keyword"],
    ["postgresql", "SELECT 1;", "hljs-keyword"],
    ["sqlite", "SELECT 1;", "hljs-keyword"],
    ["python", "def f(): pass", "hljs-keyword"],
    ["py", "def f(): pass", "hljs-keyword"],
    ["go", "func main() {}", "hljs-keyword"],
    ["rust", "fn main() {}", "hljs-keyword"],
    ["css", "a { color: red }", "hljs-selector-tag"],
    ["html", '<a href="x">y</a>', "hljs-tag"],
  ])("colors a %s block", (language, source, expected) => {
    expect(classesOf(highlight(root(block(language, source))))).toContain(
      expected,
    );
  });

  test("matches the language name regardless of case", () => {
    expect(classesOf(highlight(root(block("TS", "const x = 1;"))))).toContain(
      "hljs-keyword",
    );
  });

  test("keeps the language class on the code element", () => {
    const [pre] = highlight(root(block("ts", "const x = 1;"))).children ?? [];
    const [code] = pre?.children ?? [];

    expect(code?.properties?.className).toEqual(["language-ts"]);
  });

  test("keeps the source text of a colored block", () => {
    const source = "const x = 'a';\n// note\n";
    const [pre] = highlight(root(block("ts", source))).children ?? [];
    const [code] = pre?.children ?? [];

    expect(textOf(code)).toBe(source);
  });

  test("colors a block nested in a list or a quote", () => {
    const tree = root(
      element("blockquote", {}, element("li", {}, block("ts", "const x = 1;"))),
    );

    expect(classesOf(highlight(tree))).toContain("hljs-keyword");
  });

  test("does not change the input tree", () => {
    const tree = root(block("ts", "const x = 1;"));
    highlight(tree);

    expect(tree).toEqual(root(block("ts", "const x = 1;")));
  });

  test.each([
    [
      "no language",
      element("pre", {}, element("code", {}, text("const x = 1;"))),
    ],
    ["an unknown language", block("cobol", "const x = 1;")],
    ["an empty language", block("", "const x = 1;")],
    ["a prototype key as the language", block("__proto__", "const x = 1;")],
    [
      "a class that is not a language",
      element("pre", {}, element("code", { className: ["hljs"] }, text("a"))),
    ],
    [
      "a class as a plain string",
      element(
        "pre",
        {},
        element("code", { className: "language-ts" }, text("const x = 1;")),
      ),
    ],
    [
      "a code element without properties",
      element(
        "pre",
        {},
        { type: "element", tagName: "code", children: [text("a")] },
      ),
    ],
    [
      "a code element with an element child",
      element(
        "pre",
        {},
        element(
          "code",
          { className: ["language-ts"] },
          element("b", {}, text("a")),
        ),
      ),
    ],
    [
      "a text node without a value",
      element(
        "pre",
        {},
        element("code", { className: ["language-ts"] }, { type: "text" }),
      ),
    ],
    [
      "a code element without children",
      element(
        "pre",
        {},
        {
          type: "element",
          tagName: "code",
          properties: { className: ["language-ts"] },
        },
      ),
    ],
    [
      "a block over the size limit",
      block("ts", "a".repeat(MARKDOWN_HIGHLIGHT_MAX_CHARS + 1)),
    ],
  ])("leaves %s as it is", (_case, pre) => {
    expect(highlight(root(pre))).toEqual(root(pre));
  });

  test("colors a block at the size limit", () => {
    const code = "const x = 1;";
    const source =
      code + " ".repeat(MARKDOWN_HIGHLIGHT_MAX_CHARS - code.length);

    expect(classesOf(highlight(root(block("ts", source))))).toContain(
      "hljs-keyword",
    );
  });

  test("leaves inline code as it is, even with a language class", () => {
    const inline = element(
      "p",
      {},
      element("code", { className: ["language-ts"] }, text("const x = 1;")),
    );

    expect(highlight(root(inline))).toEqual(root(inline));
  });

  test("leaves a pre without a code element as it is", () => {
    const pre = element("pre", {}, text("const x = 1;"));

    expect(highlight(root(pre))).toEqual(root(pre));
  });

  test("leaves a node without children as it is", () => {
    expect(highlight(text("a"))).toEqual(text("a"));
  });

  test("colors only the highlighted code when a pre has other children", () => {
    const tree = root(
      element(
        "pre",
        {},
        element("span", {}, text("a")),
        block("ts", "const x = 1;"),
      ),
    );

    expect(classesOf(highlight(tree))).toContain("hljs-keyword");
  });

  test("works through react-markdown without a language class change", () => {
    const html = renderToStaticMarkup(
      createElement(
        Markdown,
        { rehypePlugins: [rehypeSyntaxHighlight] },
        "```ts\nconst x = 1;\n```\n",
      ),
    );

    expect(html).toBe(
      '<pre><code class="language-ts"><span class="hljs-keyword">const</span> x = <span class="hljs-number">1</span>;\n</code></pre>',
    );
  });

  test("does not color a block without a language through react-markdown", () => {
    const html = renderToStaticMarkup(
      createElement(
        Markdown,
        { rehypePlugins: [rehypeSyntaxHighlight] },
        "```\nconst x = 1;\n```\n",
      ),
    );

    expect(html).toBe("<pre><code>const x = 1;\n</code></pre>");
  });

  test("does not color inline code through react-markdown", () => {
    const html = renderToStaticMarkup(
      createElement(
        Markdown,
        { rehypePlugins: [rehypeSyntaxHighlight] },
        "`const x = 1;`",
      ),
    );

    expect(html).toBe("<p><code>const x = 1;</code></p>");
  });
});

describe("highlightCodeBlocks", () => {
  const throwing = {
    registered: () => true,
    highlight: (): never => {
      throw new Error("Highlight failed");
    },
  };

  test("leaves a block as it is when the highlighter throws", () => {
    const tree = root(block("ts", "const x = 1;"));

    expect(highlightCodeBlocks(tree, throwing)).toEqual(tree);
  });

  test("leaves a block as it is when the language check throws", () => {
    const tree = root(block("ts", "const x = 1;"));
    const highlighter = {
      registered: (): boolean => {
        throw new Error("Check failed");
      },
      highlight: throwing.highlight,
    };

    expect(highlightCodeBlocks(tree, highlighter)).toEqual(tree);
  });
});

function textOf(node: HastNode | undefined): string {
  if (node === undefined) return "";
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(textOf).join("");
}

describe("highlightCodeBlocks in a deep nesting", () => {
  test("does not run out of stack for ten thousand levels", () => {
    let tree: HastNode = { type: "text", value: "x" };
    for (let level = 0; level < 10_000; level++) {
      tree = {
        type: "element",
        tagName: "blockquote",
        properties: {},
        children: [tree],
      };
    }

    expect(() =>
      highlightCodeBlocks({ type: "root", children: [tree] }),
    ).not.toThrow();
  });
});
