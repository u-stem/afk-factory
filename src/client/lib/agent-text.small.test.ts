import { describe, expect, test } from "bun:test";

import {
  demoteHeadings,
  rehypeAgentText,
  replaceLinksWithText,
} from "@/client/lib/agent-text";
import type { HastNode } from "@/client/lib/phrase-breaks";

function text(value: string): HastNode {
  return { type: "text", value };
}

function element(
  tagName: string,
  properties: Record<string, unknown>,
  ...children: HastNode[]
): HastNode {
  return { type: "element", tagName, properties, children };
}

function root(...children: HastNode[]): HastNode {
  return { type: "root", children };
}

function link(href: string, ...children: HastNode[]): HastNode {
  return element("a", { href }, ...children);
}

function firstChildrenOf(tree: HastNode): readonly HastNode[] | undefined {
  return tree.children?.[0]?.children;
}

describe("replaceLinksWithText", () => {
  test("prints the text and the address of a link whose text is different", () => {
    const tree = root(
      element("p", {}, link("https://example.com/a", text("the page"))),
    );

    expect(firstChildrenOf(replaceLinksWithText(tree))).toEqual([
      text("the page"),
      text(" (https://example.com/a)"),
    ]);
  });

  test("adds no address for a link into the same page", () => {
    const tree = root(element("p", {}, link("#user-content-fn-1", text("1"))));

    expect(firstChildrenOf(replaceLinksWithText(tree))).toEqual([text("1")]);
  });

  test("prints a link whose text is its address once", () => {
    const tree = root(
      element(
        "p",
        {},
        link("https://example.com/a", text("https://example.com/a")),
      ),
    );

    expect(firstChildrenOf(replaceLinksWithText(tree))).toEqual([
      text("https://example.com/a"),
    ]);
  });

  test("prints a www autolink once", () => {
    const tree = root(
      element("p", {}, link("http://www.example.com", text("www.example.com"))),
    );

    expect(firstChildrenOf(replaceLinksWithText(tree))).toEqual([
      text("www.example.com"),
    ]);
  });

  test("prints an email autolink once", () => {
    const tree = root(
      element("p", {}, link("mailto:a@example.com", text("a@example.com"))),
    );

    expect(firstChildrenOf(replaceLinksWithText(tree))).toEqual([
      text("a@example.com"),
    ]);
  });

  test("keeps the markup inside the link text", () => {
    const strong = element("strong", {}, text("bold"));
    const tree = root(element("p", {}, link("https://example.com", strong)));

    expect(firstChildrenOf(replaceLinksWithText(tree))).toEqual([
      strong,
      text(" (https://example.com)"),
    ]);
  });

  test("prints a javascript address as plain text", () => {
    const tree = root(
      element("p", {}, link("javascript:alert(1)", text("click"))),
    );

    expect(firstChildrenOf(replaceLinksWithText(tree))).toEqual([
      text("click"),
      text(" (javascript:alert(1))"),
    ]);
  });

  test("prints the text only when the link has no address", () => {
    const tree = root(element("p", {}, element("a", {}, text("anchor"))));

    expect(firstChildrenOf(replaceLinksWithText(tree))).toEqual([
      text("anchor"),
    ]);
  });

  test("reaches links inside other elements", () => {
    const item = element("li", {}, link("https://x.test", text("x")));
    const tree = root(element("ul", {}, item));

    expect(JSON.stringify(replaceLinksWithText(tree))).not.toContain(
      '"tagName":"a"',
    );
  });

  test("leaves the other elements as they are", () => {
    const tree = root(element("p", {}, text("plain")));

    expect(replaceLinksWithText(tree)).toEqual(tree);
  });

  test("handles a link that has no properties and no children", () => {
    const tree = root(element("p", {}, { type: "element", tagName: "a" }));

    expect(firstChildrenOf(replaceLinksWithText(tree))).toEqual([]);
  });

  test("prints only the address for a link that has an address but no children", () => {
    const tree = root(
      element(
        "p",
        {},
        {
          type: "element",
          tagName: "a",
          properties: { href: "https://x.test" },
        },
      ),
    );

    expect(firstChildrenOf(replaceLinksWithText(tree))).toEqual([
      text(" (https://x.test)"),
    ]);
  });

  test("reads a text node without a value as empty", () => {
    const tree = root(
      element("p", {}, link("https://x.test", { type: "text" })),
    );

    expect(firstChildrenOf(replaceLinksWithText(tree))).toEqual([
      { type: "text" },
      text(" (https://x.test)"),
    ]);
  });
});

describe("demoteHeadings", () => {
  test.each([
    ["h1", "h4"],
    ["h2", "h4"],
    ["h3", "h4"],
    ["h4", "h4"],
  ])("puts the first heading %s in a text under h3 at %s", (from, to) => {
    const tree = root(element(from, {}, text("title")));

    expect(demoteHeadings(tree, 4).children?.[0]?.tagName).toBe(to);
  });

  test("moves the headings down by the base, one below the other", () => {
    const tree = root(
      element("h1", {}, text("a")),
      element("h2", {}, text("b")),
      element("h3", {}, text("c")),
    );

    expect(
      demoteHeadings(tree, 4).children?.map((child) => child.tagName),
    ).toEqual(["h4", "h5", "h6"]);
  });

  test("keeps the headings at h6 at the deepest", () => {
    const tree = root(
      element("h1", {}, text("a")),
      element("h2", {}, text("b")),
      element("h3", {}, text("c")),
      element("h4", {}, text("d")),
      element("h5", {}, text("e")),
      element("h6", {}, text("f")),
    );

    expect(
      demoteHeadings(tree, 4).children?.map((child) => child.tagName),
    ).toEqual(["h4", "h5", "h6", "h6", "h6", "h6"]);
  });

  test("starts a text under the page heading at h2", () => {
    const tree = root(
      element("h1", {}, text("a")),
      element("h2", {}, text("b")),
      element("h3", {}, text("c")),
    );

    expect(
      demoteHeadings(tree, 2).children?.map((child) => child.tagName),
    ).toEqual(["h2", "h3", "h4"]);
  });

  test("does not jump over a level when the text starts with a deeper heading", () => {
    const tree = root(
      element("h3", {}, text("a")),
      element("h5", {}, text("b")),
    );

    expect(
      demoteHeadings(tree, 2).children?.map((child) => child.tagName),
    ).toEqual(["h2", "h3"]);
  });

  test("lets a heading go back up to a shallower level", () => {
    const tree = root(
      element("h1", {}, text("a")),
      element("h2", {}, text("b")),
      element("h1", {}, text("c")),
    );

    expect(
      demoteHeadings(tree, 2).children?.map((child) => child.tagName),
    ).toEqual(["h2", "h3", "h2"]);
  });

  test.each([
    {
      name: "keeps two headings of the same level at the same level",
      base: 2,
      from: ["h2", "h2"],
      to: ["h2", "h2"],
    },
    {
      name: "keeps three headings of the same level at the same level",
      base: 2,
      from: ["h2", "h2", "h2"],
      to: ["h2", "h2", "h2"],
    },
    {
      name: "keeps the siblings of a first heading that starts deeper than h1",
      base: 3,
      from: ["h3", "h3"],
      to: ["h3", "h3"],
    },
    {
      name: "puts a title, its sections and their subsections one level apart",
      base: 2,
      from: ["h1", "h2", "h3", "h2"],
      to: ["h2", "h3", "h4", "h3"],
    },
    {
      name: "puts a heading shallower than the first one beside it",
      base: 2,
      from: ["h3", "h2", "h3"],
      to: ["h2", "h2", "h3"],
    },
    {
      name: "puts a deeper heading one below its parent, however far it skips",
      base: 2,
      from: ["h2", "h4", "h2"],
      to: ["h2", "h3", "h2"],
    },
    {
      name: "keeps the siblings of a skipped level together",
      base: 2,
      from: ["h2", "h4", "h4", "h2"],
      to: ["h2", "h3", "h3", "h2"],
    },
    {
      name: "starts again from the base after a heading of the shallowest level",
      base: 4,
      from: ["h2", "h3", "h1", "h2"],
      to: ["h4", "h5", "h4", "h5"],
    },
    {
      name: "keeps siblings at h6 when the levels run out",
      base: 5,
      from: ["h1", "h2", "h3", "h3", "h2"],
      to: ["h5", "h6", "h6", "h6", "h6"],
    },
  ])("$name", ({ base, from, to }) => {
    const tree = root(...from.map((tag) => element(tag, {}, text("x"))));

    expect(
      demoteHeadings(tree, base).children?.map((child) => child.tagName),
    ).toEqual([...to]);
  });

  test("keeps sibling headings together across other elements", () => {
    const tree = root(
      element("blockquote", {}, element("h2", {}, text("a"))),
      element("ul", {}, element("li", {}, element("h2", {}, text("b")))),
      element("h2", {}, text("c")),
    );

    const result = demoteHeadings(tree, 2);

    expect([
      result.children?.[0]?.children?.[0]?.tagName,
      result.children?.[1]?.children?.[0]?.children?.[0]?.tagName,
      result.children?.[2]?.tagName,
    ]).toEqual(["h2", "h2", "h2"]);
  });

  test("keeps the text of a heading", () => {
    const tree = root(element("h1", {}, text("title")));

    expect(firstChildrenOf(demoteHeadings(tree, 4))).toEqual([text("title")]);
  });

  test("reaches headings inside other elements, in the order of the document", () => {
    const tree = root(
      element("blockquote", {}, element("h2", {}, text("t"))),
      element("h1", {}, text("u")),
    );

    const result = demoteHeadings(tree, 2);

    expect([
      result.children?.[0]?.children?.[0]?.tagName,
      result.children?.[1]?.tagName,
    ]).toEqual(["h2", "h2"]);
  });

  test("leaves the other elements as they are", () => {
    const tree = root(element("p", {}, text("plain")));

    expect(demoteHeadings(tree, 4)).toEqual(tree);
  });

  test("does not take an element named like a heading for one", () => {
    const tree = root(element("h7", {}, text("x")), element("hr", {}));

    expect(demoteHeadings(tree, 4).children?.[0]?.tagName).toBe("h7");
  });

  test("does not take an element without a name for a heading", () => {
    const tree = root({ type: "element", children: [text("x")] });

    expect(demoteHeadings(tree, 4).children?.[0]?.tagName).toBeUndefined();
  });
});

describe("rehypeAgentText", () => {
  test("replaces links and demotes headings in one pass", () => {
    const tree = root(
      element("h1", {}, text("t")),
      element("p", {}, link("https://x.test", text("x"))),
    );

    expect(rehypeAgentText({ base: 4 })(tree)).toEqual(
      root(
        element("h4", {}, text("t")),
        element("p", {}, text("x"), text(" (https://x.test)")),
      ),
    );
  });
});

// 入れ子の段を、`levels` 段、内側から作る。呼び出しを重ねない。
function nested(tagName: string, levels: number, leaf: HastNode): HastNode {
  let tree = leaf;
  for (let level = 0; level < levels; level++) {
    tree = element(tagName, {}, tree);
  }
  return tree;
}

function descend(tree: HastNode, steps: number): HastNode | undefined {
  let node: HastNode | undefined = tree;
  for (let step = 0; step < steps; step++) node = node?.children?.[0];
  return node;
}

describe("a deep nesting", () => {
  test("keeps no link in a nesting of ten thousand levels, and does not run out of stack", () => {
    const tree = root(
      nested("blockquote", 10_000, link("https://example.com/a", text("x"))),
    );

    const replaced = replaceLinksWithText(tree);

    expect(descend(replaced, 51)).toEqual({ type: "text", value: "x" });
  });

  test("keeps the elements up to the limit", () => {
    const tree = root(nested("blockquote", 10, text("x")));

    expect(descend(replaceLinksWithText(tree), 9)?.tagName).toBe("blockquote");
  });

  test("replaces a link in the levels up to the limit as before", () => {
    const tree = root(
      nested("blockquote", 10, link("https://example.com/a", text("page"))),
    );

    expect(descend(replaceLinksWithText(tree), 11)).toEqual(text("page"));
  });

  test("replaces a link whose text is below the limit with its text only", () => {
    const tree = root(
      nested(
        "blockquote",
        45,
        link("https://example.com/a", nested("em", 20, text("deep"))),
      ),
    );

    expect(JSON.stringify(replaceLinksWithText(tree))).not.toContain("href");
  });

  test("demotes the headings without running out of stack in ten thousand levels", () => {
    const tree = root(
      nested("blockquote", 10_000, element("h1", {}, text("x"))),
    );

    expect(() => demoteHeadings(tree, 4)).not.toThrow();
  });

  test("turns the levels below the limit of the headings into one text", () => {
    const tree = root(nested("blockquote", 100, element("h1", {}, text("x"))));

    expect(descend(demoteHeadings(tree, 4), 51)).toEqual(text("x"));
  });

  test("demotes a heading in the levels up to the limit", () => {
    const tree = root(nested("blockquote", 10, element("h1", {}, text("x"))));

    expect(descend(demoteHeadings(tree, 4), 11)?.tagName).toBe("h4");
  });
});

describe("a node without children", () => {
  test("is returned as it is by replaceLinksWithText", () => {
    expect(replaceLinksWithText(text("x"))).toEqual(text("x"));
  });

  test("is returned as it is by demoteHeadings", () => {
    expect(demoteHeadings(text("x"), 4)).toEqual(text("x"));
  });
});

describe("a link that is a child of the root", () => {
  test("is replaced by replaceLinksWithText as well", () => {
    const tree = root(link("https://example.com/a", text("page")));

    expect(replaceLinksWithText(tree).children).toEqual([
      text("page"),
      text(" (https://example.com/a)"),
    ]);
  });
});
