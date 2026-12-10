import { describe, expect, test } from "bun:test";

import {
  literalFootnotes,
  type MdastNode,
  remarkLiteralFootnotes,
} from "@/client/lib/agent-footnotes";
import { MAX_TREE_DEPTH } from "@/client/lib/phrase-breaks";

function text(value: string): MdastNode {
  return { type: "text", value };
}

function paragraph(...children: MdastNode[]): MdastNode {
  return { type: "paragraph", children };
}

function root(...children: MdastNode[]): MdastNode {
  return { type: "root", children };
}

describe("literalFootnotes", () => {
  test("turns a reference into the text that was written", () => {
    const tree = root(
      paragraph(text("a"), {
        type: "footnoteReference",
        identifier: "1",
        label: "1",
      }),
    );

    expect(literalFootnotes(tree).children?.[0]?.children).toEqual([
      text("a"),
      text("[^1]"),
    ]);
  });

  test("uses the label as it was written, not the identifier", () => {
    const tree = root(
      paragraph({ type: "footnoteReference", identifier: "a", label: "A" }),
    );

    expect(literalFootnotes(tree).children?.[0]?.children).toEqual([
      text("[^A]"),
    ]);
  });

  test("falls back to the identifier when the label is missing", () => {
    const tree = root(
      paragraph({ type: "footnoteReference", identifier: "a" }),
    );

    expect(literalFootnotes(tree).children?.[0]?.children).toEqual([
      text("[^a]"),
    ]);
  });

  test("falls back to an empty label when there is none", () => {
    const tree = root(paragraph({ type: "footnoteReference" }));

    expect(literalFootnotes(tree).children?.[0]?.children).toEqual([
      text("[^]"),
    ]);
  });

  test("turns a definition into a paragraph that starts with its label", () => {
    const tree = root({
      type: "footnoteDefinition",
      identifier: "1",
      label: "1",
      children: [paragraph(text("note"))],
    });

    expect(literalFootnotes(tree).children).toEqual([
      paragraph(text("[^1]: "), text("note")),
    ]);
  });

  test("keeps a first paragraph that has no children", () => {
    const tree = root({
      type: "footnoteDefinition",
      identifier: "1",
      label: "1",
      children: [{ type: "paragraph" }],
    });

    expect(literalFootnotes(tree).children).toEqual([
      paragraph(text("[^1]: ")),
    ]);
  });

  test("keeps the blocks that follow the first paragraph of a definition", () => {
    const tree = root({
      type: "footnoteDefinition",
      identifier: "1",
      label: "1",
      children: [paragraph(text("a")), paragraph(text("b"))],
    });

    expect(literalFootnotes(tree).children).toEqual([
      paragraph(text("[^1]: "), text("a")),
      paragraph(text("b")),
    ]);
  });

  test("puts the label in its own paragraph when a definition starts with another block", () => {
    const code: MdastNode = { type: "code", value: "x" };
    const tree = root({
      type: "footnoteDefinition",
      identifier: "1",
      label: "1",
      children: [code],
    });

    expect(literalFootnotes(tree).children).toEqual([
      paragraph(text("[^1]: ")),
      code,
    ]);
  });

  test("turns a definition without a body into its label only", () => {
    const tree = root({
      type: "footnoteDefinition",
      identifier: "1",
      label: "1",
    });

    expect(literalFootnotes(tree).children).toEqual([
      paragraph(text("[^1]: ")),
    ]);
  });

  test("changes a footnote inside a quote", () => {
    const tree = root({
      type: "blockquote",
      children: [
        paragraph({ type: "footnoteReference", identifier: "1", label: "1" }),
      ],
    });

    expect(
      literalFootnotes(tree).children?.[0]?.children?.[0]?.children,
    ).toEqual([text("[^1]")]);
  });

  test("returns a node without children as it is", () => {
    expect(literalFootnotes(text("x"))).toEqual(text("x"));
  });

  test("does not change the tree it was given", () => {
    const tree = root(
      paragraph({ type: "footnoteReference", identifier: "1", label: "1" }),
    );

    literalFootnotes(tree);

    expect(tree.children?.[0]?.children?.[0]?.type).toBe("footnoteReference");
  });

  describe("in a deep nesting", () => {
    function deep(levels: number, leaf: MdastNode): MdastNode {
      let tree = leaf;
      for (let level = 0; level < levels; level++) {
        tree = { type: "blockquote", children: [tree] };
      }
      return root(tree);
    }

    test("does not run out of stack for ten thousand levels", () => {
      expect(() =>
        literalFootnotes(deep(10_000, paragraph(text("x")))),
      ).not.toThrow();
    });

    test("turns what is below the limit into the text, with no footnote left", () => {
      const tree = deep(
        MAX_TREE_DEPTH + 5,
        paragraph(text("x"), {
          type: "footnoteReference",
          identifier: "1",
          label: "1",
        }),
      );
      let node: MdastNode | undefined = literalFootnotes(tree);
      for (let step = 0; step <= MAX_TREE_DEPTH; step++) {
        node = node?.children?.[0];
      }

      expect(node).toEqual(text("x"));
    });

    test("keeps the code of a deep part as text", () => {
      const tree = deep(MAX_TREE_DEPTH + 5, {
        type: "code",
        value: "const a = 1;",
      });
      let node: MdastNode | undefined = literalFootnotes(tree);
      for (let step = 0; step <= MAX_TREE_DEPTH; step++) {
        node = node?.children?.[0];
      }

      expect(node).toEqual(text("const a = 1;"));
    });
  });
});

describe("remarkLiteralFootnotes", () => {
  test("returns the transformer that changes the footnotes", () => {
    const tree = root(
      paragraph({ type: "footnoteReference", identifier: "1", label: "1" }),
    );

    expect(remarkLiteralFootnotes()(tree).children?.[0]?.children).toEqual([
      text("[^1]"),
    ]);
  });
});
