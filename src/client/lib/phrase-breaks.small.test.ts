import { describe, expect, test } from "bun:test";

import {
  type HastNode,
  insertPhraseBreaks,
  rehypePhraseBreaks,
} from "@/client/lib/phrase-breaks";

const WBR = { type: "element", tagName: "wbr", properties: {}, children: [] };

function paragraph(...children: HastNode[]): HastNode {
  return { type: "element", tagName: "p", properties: {}, children };
}

function link(...children: HastNode[]): HastNode {
  return { type: "element", tagName: "a", properties: { href: "#" }, children };
}

function nowrap(text: string): HastNode {
  return {
    type: "element",
    tagName: "span",
    properties: { className: ["whitespace-nowrap"] },
    children: [{ type: "text", value: text }],
  };
}

describe("insertPhraseBreaks", () => {
  test("puts a break between the phrases of a text", () => {
    const tree = {
      type: "root",
      children: [paragraph({ type: "text", value: "30 分で無効にする。" })],
    };

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual({
      type: "root",
      children: [
        paragraph(
          // 数字と日本語の間の空白では、改行させない。
          { type: "text", value: "3" },
          nowrap("0 分"),
          { type: "text", value: "で" },
          WBR,
          { type: "text", value: "無効に" },
          WBR,
          { type: "text", value: "する。" },
        ),
      ],
    });
  });

  test("wraps the letters around ASCII symbols so they do not break", () => {
    const tree = paragraph({ type: "text", value: "a/b" });

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(paragraph(nowrap("a/b")));
  });

  test("adds nothing at the edge of a link followed by Japanese text", () => {
    const tree = paragraph(link({ type: "text", value: "acme/blog-web" }), {
      type: "text",
      value: "を使う",
    });

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(
      paragraph(
        link(
          { type: "text", value: "acm" },
          nowrap("e/b"),
          { type: "text", value: "lo" },
          nowrap("g-w"),
          { type: "text", value: "eb" },
        ),
        { type: "text", value: "を" },
        WBR,
        { type: "text", value: "使う" },
      ),
    );
  });

  test("breaks the text inside a nested element", () => {
    const tree = paragraph({
      type: "element",
      tagName: "strong",
      properties: {},
      children: [{ type: "text", value: "無効にする" }],
    });

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(
      paragraph({
        type: "element",
        tagName: "strong",
        properties: {},
        children: [
          { type: "text", value: "無効に" },
          WBR,
          { type: "text", value: "する" },
        ],
      }),
    );
  });

  test.each(["code", "pre"])("keeps the text inside %s as it is", (tagName) => {
    const tree: HastNode = {
      type: "element",
      tagName,
      properties: {},
      children: [{ type: "text", value: "無効にする" }],
    };

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(tree);
  });

  test("drops a text node without a value", () => {
    const tree = paragraph({ type: "text" });

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(paragraph());
  });

  test("keeps a node without children as it is", () => {
    const node: HastNode = { type: "comment", value: "x" };

    const result = insertPhraseBreaks(node);

    expect(result).toEqual(node);
  });
});

describe("rehypePhraseBreaks", () => {
  test("returns a transformer that puts breaks into a tree", () => {
    const tree = paragraph({ type: "text", value: "無効にする" });

    const result = rehypePhraseBreaks()(tree);

    expect(result).toEqual(
      paragraph({ type: "text", value: "無効に" }, WBR, {
        type: "text",
        value: "する",
      }),
    );
  });
});
