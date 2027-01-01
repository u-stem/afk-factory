import { describe, expect, test } from "bun:test";

import {
  type HastNode,
  hastText,
  keepPartsTogether,
  MAX_TREE_DEPTH,
  rehypeKeptParts,
} from "@/client/lib/hast-text";

function element(tagName: string, ...children: HastNode[]): HastNode {
  return { type: "element", tagName, properties: {}, children };
}

const text = (value: string): HastNode => ({ type: "text", value });
const paragraph = (...children: HastNode[]) => element("p", ...children);

function nowrap(value: string): HastNode {
  return {
    type: "element",
    tagName: "span",
    properties: { className: ["whitespace-nowrap"] },
    children: [text(value)],
  };
}

describe("keepPartsTogether", () => {
  test("wraps only what must not break", () => {
    expect(keepPartsTogether(paragraph(text("指摘は2件ある")))).toEqual(
      paragraph(text("指摘は"), nowrap("2件"), text("ある")),
    );
  });

  test("leaves an ordinary sentence as one text", () => {
    const tree = paragraph(text("予期しない停止はありません。"));

    expect(keepPartsTogether(tree)).toEqual(tree);
  });

  test("looks inside a nested element", () => {
    expect(
      keepPartsTogether(paragraph(element("strong", text("2件")))),
    ).toEqual(paragraph(element("strong", nowrap("2件"))));
  });

  test.each(["code", "pre"])("keeps the text inside %s as it is", (tagName) => {
    const tree = paragraph(element(tagName, text("src/a.ts")));

    expect(keepPartsTogether(tree)).toEqual(tree);
  });

  test("drops a text node without a value", () => {
    expect(keepPartsTogether(paragraph({ type: "text" }))).toEqual(paragraph());
  });

  test.each([
    ["at the root", (node: HastNode) => node],
    ["in a tree", (node: HastNode) => paragraph(node)],
  ])("keeps a node without children as it is %s", (_case, place) => {
    const tree = place({ type: "comment", value: "x" });

    expect(keepPartsTogether(tree)).toEqual(tree);
  });
});

describe("rehypeKeptParts", () => {
  test("returns a transformer that wraps the parts of a tree", () => {
    expect(rehypeKeptParts()(paragraph(text("2件")))).toEqual(
      paragraph(nowrap("2件")),
    );
  });
});

// 引用の入れ子を、`levels` 段、内側から作る。呼び出しを重ねない。
function nestedQuotes(levels: number, leaf: HastNode): HastNode {
  let tree = leaf;
  for (let level = 0; level < levels; level++) {
    tree = {
      type: "element",
      tagName: "blockquote",
      properties: {},
      children: [tree],
    };
  }
  return tree;
}

// 木を `steps` 段、最初の子へたどる。
function descend(tree: HastNode, steps: number): HastNode | undefined {
  let node: HastNode | undefined = tree;
  for (let step = 0; step < steps; step++) node = node?.children?.[0];
  return node;
}

describe("a deep nesting", () => {
  const LEAF = paragraph({ type: "text", value: "deep" });

  test("does not run out of stack for ten thousand levels", () => {
    const tree: HastNode = {
      type: "root",
      children: [nestedQuotes(10_000, LEAF)],
    };

    expect(() => keepPartsTogether(tree)).not.toThrow();
  });

  test("keeps the levels up to the limit as elements", () => {
    const tree: HastNode = {
      type: "root",
      children: [nestedQuotes(MAX_TREE_DEPTH - 1, LEAF)],
    };

    expect(descend(keepPartsTogether(tree), MAX_TREE_DEPTH - 1)?.tagName).toBe(
      "blockquote",
    );
  });

  test("turns what is below the limit into one text", () => {
    const tree: HastNode = {
      type: "root",
      children: [nestedQuotes(MAX_TREE_DEPTH + 20, LEAF)],
    };

    expect(descend(keepPartsTogether(tree), MAX_TREE_DEPTH + 1)).toEqual({
      type: "text",
      value: "deep",
    });
  });
});

describe("hastText", () => {
  test("joins the text of a tree in order", () => {
    const tree = paragraph(
      { type: "text", value: "a" },
      {
        type: "element",
        tagName: "em",
        properties: {},
        children: [
          { type: "text", value: "b" },
          { type: "text", value: "c" },
        ],
      },
      { type: "text", value: "d" },
    );

    expect(hastText(tree)).toBe("abcd");
  });

  test("reads a text without a value as empty", () => {
    expect(hastText(paragraph({ type: "text" }))).toBe("");
  });

  test("does not run out of stack for ten thousand levels", () => {
    expect(
      hastText(nestedQuotes(10_000, { type: "text", value: "deep" })),
    ).toBe("deep");
  });
});
