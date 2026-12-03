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
          { type: "text", value: "30 分で" },
          WBR,
          { type: "text", value: "無効に" },
          WBR,
          { type: "text", value: "する。" },
        ),
      ],
    });
  });

  test("wraps a run with ASCII symbols so it does not break", () => {
    const tree = paragraph({ type: "text", value: "a/b" });

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(
      paragraph({
        type: "element",
        tagName: "span",
        properties: {
          className: ["inline-block", "[text-decoration:inherit]"],
        },
        children: [{ type: "text", value: "a/b" }],
      }),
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
