import { describe, expect, test } from "bun:test";

import { diagramSourceOf } from "@/client/lib/diagram-source";

const pre = (className: unknown, text: string) => ({
  type: "element",
  tagName: "pre",
  children: [
    {
      type: "element",
      tagName: "code",
      properties: { className },
      children: [{ type: "text", value: text }],
    },
  ],
});

describe("diagramSourceOf", () => {
  test("returns the text of a mermaid block without the blank ends", () => {
    expect(diagramSourceOf(pre(["language-mermaid"], "\nA --> B\n"))).toBe(
      "A --> B",
    );
  });

  test.each([
    ["no node", undefined],
    ["an empty pre", { type: "element", tagName: "pre", children: [] }],
    ["a block without a language", pre(undefined, "A --> B")],
    ["another language", pre(["language-ts"], "A --> B")],
    ["a blank diagram", pre(["language-mermaid"], " \n")],
  ])("returns undefined (%s)", (_case, node) => {
    expect(diagramSourceOf(node)).toBeUndefined();
  });
});
