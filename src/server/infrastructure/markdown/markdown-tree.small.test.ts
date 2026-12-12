import { describe, expect, test } from "bun:test";

import {
  childrenOf,
  parseMarkdown,
  spanOf,
  walk,
  walkContext,
  walkSpans,
} from "@/server/infrastructure/markdown/markdown-tree";

describe("parseMarkdown", () => {
  test("reads a table", () => {
    expect(parseMarkdown("| a |\n|---|\n| b |").children[0]?.type).toBe(
      "table",
    );
  });

  test("keeps the position of the text around an address", () => {
    const root = parseMarkdown("x https://a.b/c y");
    const paragraph = root.children[0];
    const kinds =
      paragraph === undefined
        ? []
        : childrenOf(paragraph).map((node) => spanOf(node)?.start);
    expect(kinds).toEqual([0, 2, 15]);
  });
});

describe("spanOf", () => {
  test("gives the range of a node", () => {
    expect(spanOf(parseMarkdown("ab"))).toEqual({ start: 0, end: 2 });
  });

  test("gives null for a node without a position", () => {
    expect(spanOf({ type: "text", value: "x" })).toBeNull();
  });
});

describe("childrenOf", () => {
  test("gives the children", () => {
    expect(childrenOf(parseMarkdown("a\n\nb")).length).toBe(2);
  });

  test("gives nothing for a node without children", () => {
    expect(childrenOf({ type: "text", value: "x" })).toEqual([]);
  });
});

describe("walk", () => {
  function types(text: string, skip?: string): string[] {
    const seen: string[] = [];
    walk(parseMarkdown(text), (node) => {
      seen.push(node.type);
      return node.type !== skip;
    });
    return seen;
  }

  test("visits the nodes in the order of the text", () => {
    expect(types("*a* `b`")).toEqual([
      "root",
      "paragraph",
      "emphasis",
      "text",
      "text",
      "inlineCode",
    ]);
  });

  test("does not enter a node that is refused", () => {
    expect(types("*a* b", "emphasis")).toEqual([
      "root",
      "paragraph",
      "emphasis",
      "text",
    ]);
  });

  test("goes through a deep nest without a stack overflow", () => {
    expect(types("> ".repeat(20_000)).length).toBeGreaterThan(20_000);
  });

  test("goes through a node with many children", () => {
    expect(types("a\n\n".repeat(30_000)).length).toBe(60_001);
  });
});

describe("walkSpans", () => {
  test("gives the range of each node", () => {
    const seen: string[] = [];
    walkSpans(parseMarkdown("a *b*"), (node, span) => {
      seen.push(`${node.type}:${span.start}-${span.end}`);
    });
    expect(seen).toEqual([
      "root:0-5",
      "paragraph:0-5",
      "text:0-2",
      "emphasis:2-5",
      "text:3-4",
    ]);
  });

  test("goes through a node without a position to its children", () => {
    const seen: string[] = [];
    walkSpans(
      {
        type: "root",
        children: [
          {
            type: "paragraph",
            children: [
              {
                type: "text",
                value: "x",
                position: {
                  start: { line: 1, column: 1, offset: 0 },
                  end: { line: 1, column: 2, offset: 1 },
                },
              },
            ],
          },
        ],
      },
      (node) => {
        seen.push(node.type);
      },
    );
    expect(seen).toEqual(["text"]);
  });
});

describe("walkContext", () => {
  // 文字の節ごとに、(値, リンクの中か, 表のセルの中か)を集める。
  function contexts(
    text: string,
  ): readonly (readonly [string, boolean, boolean])[] {
    const seen: [string, boolean, boolean][] = [];
    walkContext(parseMarkdown(text), (node, _span, context) => {
      if (node.type === "text") {
        seen.push([node.value, context.inLink, context.inTable]);
      }
    });
    return seen;
  }

  test("tells that a text is outside a link and a table", () => {
    expect(contexts("a")).toEqual([["a", false, false]]);
  });

  test("tells that a text is in a link", () => {
    expect(contexts("[a](u)")).toEqual([["a", true, false]]);
  });

  test("tells that a text is in a link reference", () => {
    expect(contexts("[a][r]\n\n[r]: u")).toEqual([["a", true, false]]);
  });

  test("tells that a text is in a table cell", () => {
    expect(contexts("| a |\n|---|\n| b |")).toEqual([
      ["a", false, true],
      ["b", false, true],
    ]);
  });

  test("tells that a text after a link is outside the link", () => {
    expect(contexts("[a](u) b")).toEqual([
      ["a", true, false],
      [" b", false, false],
    ]);
  });

  test("does not go into the children of a node when told not to", () => {
    const seen: string[] = [];
    walkContext(parseMarkdown("> a"), (node) => {
      seen.push(node.type);
      return node.type !== "blockquote";
    });
    expect(seen).toEqual(["root", "blockquote"]);
  });

  test("goes through a node without a position to its children", () => {
    const seen: string[] = [];
    walkContext(
      {
        type: "root",
        children: [
          {
            type: "text",
            value: "x",
            position: {
              start: { line: 1, column: 1, offset: 0 },
              end: { line: 1, column: 2, offset: 1 },
            },
          },
        ],
      },
      (node) => {
        seen.push(node.type);
      },
    );
    expect(seen).toEqual(["text"]);
  });

  test("goes through a deep tree without a deep call", () => {
    let count = 0;
    walkContext(parseMarkdown("> ".repeat(20_000)), () => {
      count += 1;
    });
    expect(count).toBeGreaterThan(1000);
  });
});
