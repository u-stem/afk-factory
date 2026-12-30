import { describe, expect, test } from "bun:test";

import type { HastNode } from "@/client/lib/phrase-breaks";

import { isCalloutKind, rehypeDocTree, transformDocTree } from "./doc-tree";

function text(value: string): HastNode {
  return { type: "text", value };
}

function element(tagName: string, children: readonly HastNode[]): HastNode {
  return { type: "element", tagName, properties: {}, children };
}

function root(...children: readonly HastNode[]): HastNode {
  return { type: "root", children };
}

describe("isCalloutKind", () => {
  test.each([
    ["warning", true],
    ["danger", false],
    [undefined, false],
  ])("answers for %p", (value, expected) => {
    expect(isCalloutKind(value)).toBe(expected);
  });
});

describe("rehypeDocTree", () => {
  test("hands the transform to react-markdown", () => {
    expect(rehypeDocTree()).toBe(transformDocTree);
  });
});

describe("transformDocTree", () => {
  test("gives a heading the anchor of its text", () => {
    const heading = element("h2", [
      element("code", [text("afktory")]),
      text(" を入れる"),
    ]);

    expect(transformDocTree(root(heading)).children?.[0]?.properties).toEqual({
      id: "afktory-を入れる",
    });
  });

  test("marks a quote that starts with an alert marker and drops the marker", () => {
    const quote = element("blockquote", [
      text("\n"),
      element("p", [
        text("[!WARNING]"),
        element("br", []),
        text("\n"),
        text("鍵を見せないでください。"),
      ]),
    ]);

    expect(transformDocTree(root(quote)).children?.[0]).toEqual({
      type: "element",
      tagName: "blockquote",
      properties: { "data-callout": "warning" },
      children: [text("\n"), element("p", [text("鍵を見せないでください。")])],
    });
  });

  test.each([
    [
      "an ordinary quote",
      element("blockquote", [element("p", [text("引用")])]),
    ],
    ["an empty quote", element("blockquote", [])],
    [
      "a quote that starts with a list",
      element("blockquote", [element("ul", [])]),
    ],
    ["a paragraph", element("p", [text("[!NOTE]")])],
    ["a quote without children", { type: "element", tagName: "blockquote" }],
    ["a text", text("本文")],
  ])("leaves %s as it is", (_name, node) => {
    expect(transformDocTree(root(node)).children?.[0]).toEqual(node);
  });

  test("keeps a quote that has only the marker as an empty callout", () => {
    const quote = element("blockquote", [element("p", [text("[!TIP]")])]);

    expect(transformDocTree(root(quote)).children?.[0]?.children).toEqual([
      element("p", []),
    ]);
  });

  test("leaves a node without children as it is", () => {
    expect(transformDocTree(text("本文"))).toEqual(text("本文"));
  });
});
