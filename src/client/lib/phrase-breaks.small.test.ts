import { describe, expect, test } from "bun:test";

import {
  type HastNode,
  hastText,
  insertPhraseBreaks,
  MAX_TREE_DEPTH,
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

// 空白で始まる部分は、前の文字との間でも改行させない class を足す。
function nowrapWithPrevious(text: string): HastNode {
  return {
    type: "element",
    tagName: "span",
    properties: { className: ["whitespace-nowrap", "keep-with-previous"] },
    children: [{ type: "text", value: text }],
  };
}

function strong(...children: HastNode[]): HastNode {
  return { type: "element", tagName: "strong", properties: {}, children };
}

function code(text: string): HastNode {
  return {
    type: "element",
    tagName: "code",
    properties: {},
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

  test("puts no break before a phrase that starts with a space", () => {
    const tree = paragraph({
      type: "text",
      value: "`afkctl` が `RangeError` で終わる",
    });

    const children = insertPhraseBreaks(tree).children ?? [];

    const spacesAfterBreak = children.filter(
      (child, index) =>
        children[index - 1]?.tagName === "wbr" &&
        hastText(child).startsWith(" "),
    );
    expect(spacesAfterBreak).toEqual([]);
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

  test("keeps the space after inline code with the particle", () => {
    const tree = paragraph(code("bun test"), {
      type: "text",
      value: " を実行します",
    });

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(
      paragraph(code("bun test"), nowrapWithPrevious(" を"), WBR, {
        type: "text",
        value: "実行します",
      }),
    );
  });

  test.each<[string, string, string, string]>([
    ["notify()", " を呼ぶ", " を", "呼ぶ"],
    ["src/", " に置く", " に", "置く"],
    ["C++", " で書く", " で", "書く"],
  ])(
    "keeps the space after inline code that ends in a symbol with the particle (%s)",
    (codeText, text, keptText, rest) => {
      // `code` の中は包まないので、端が記号の並びでも、包んだ部分どうしは接しない。
      const tree = paragraph(code(codeText), { type: "text", value: text });

      const result = insertPhraseBreaks(tree);

      expect(result).toEqual(
        paragraph(code(codeText), nowrapWithPrevious(keptText), WBR, {
          type: "text",
          value: rest,
        }),
      );
    },
  );

  test("keeps the space before inline code that starts with a symbol with the Japanese before it", () => {
    const tree = paragraph({ type: "text", value: "設定は " }, code("--watch"));

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(
      paragraph(
        { type: "text", value: "設定" },
        nowrap("は "),
        code("--watch"),
      ),
    );
  });

  test("keeps the space after code inside a link with the particle", () => {
    // 端をたどる途中に `code` があれば、その中は包まれない。
    const tree = paragraph(link(code("src/")), {
      type: "text",
      value: " に置く",
    });

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(
      paragraph(link(code("src/")), nowrapWithPrevious(" に"), WBR, {
        type: "text",
        value: "置く",
      }),
    );
  });

  test("keeps the space after a link with the particle", () => {
    const tree = paragraph(link({ type: "text", value: "GitHub" }), {
      type: "text",
      value: " の設定",
    });

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(
      paragraph(
        link({ type: "text", value: "GitHub" }),
        nowrapWithPrevious(" の"),
        WBR,
        {
          type: "text",
          value: "設定",
        },
      ),
    );
  });

  test("leaves the space after a link that ends in a symbol run breakable", () => {
    // リンクの中の `1.2` は包まれる。外の ` を` も包むと、包んだ部分どうしが接し、どこでも折り返せなくなる。
    const tree = paragraph(link({ type: "text", value: "v1.2" }), {
      type: "text",
      value: " を使う",
    });

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(
      paragraph(
        link({ type: "text", value: "v" }, nowrap("1.2")),
        { type: "text", value: " を" },
        WBR,
        { type: "text", value: "使う" },
      ),
    );
  });

  test("keeps the space before inline code with the Japanese before it", () => {
    const tree = paragraph({ type: "text", value: "設定は " }, code("bun"));

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(
      paragraph({ type: "text", value: "設定" }, nowrap("は "), code("bun")),
    );
  });

  test("keeps the space after an element without text breakable", () => {
    const image: HastNode = { type: "element", tagName: "img", properties: {} };
    const tree = paragraph(image, { type: "text", value: " の設定" });

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(
      paragraph(image, { type: "text", value: " の" }, WBR, {
        type: "text",
        value: "設定",
      }),
    );
  });

  test("looks past empty text at the edge of the element before", () => {
    const tree = paragraph(
      strong({ type: "text", value: "GitHub" }, { type: "text" }),
      { type: "text", value: " の設定" },
    );

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(
      paragraph(
        strong({ type: "text", value: "GitHub" }),
        nowrapWithPrevious(" の"),
        WBR,
        { type: "text", value: "設定" },
      ),
    );
  });

  test.each(["img", "br"])(
    "stops at an element without text at the end of the element before (%s)",
    (tagName) => {
      const empty: HastNode = { type: "element", tagName, properties: {} };
      const tree = paragraph(strong({ type: "text", value: "GitHub" }, empty), {
        type: "text",
        value: " の設定",
      });

      const result = insertPhraseBreaks(tree);

      expect(result).toEqual(
        paragraph(
          strong({ type: "text", value: "GitHub" }, empty),
          { type: "text", value: " の" },
          WBR,
          { type: "text", value: "設定" },
        ),
      );
    },
  );

  test("stops at an element without text at the start of the element after", () => {
    const image: HastNode = { type: "element", tagName: "img", properties: {} };
    const tree = paragraph(
      { type: "text", value: "設定の " },
      strong(image, { type: "text", value: "GitHub" }),
    );

    const result = insertPhraseBreaks(tree);

    expect(result).toEqual(
      paragraph(
        { type: "text", value: "設定の" },
        { type: "text", value: " " },
        strong(image, { type: "text", value: "GitHub" }),
      ),
    );
  });

  test("reads each node a bounded number of times in a deep nesting", () => {
    // `>>>…` の引用の入れ子と同じ形。外部の入力なので、深さの2乗で遅くならないことを、時間ではなく読んだ回数で確かめる。
    const depth = 300;
    let reads = 0;
    const counted = (node: HastNode, children: readonly HastNode[]): HastNode =>
      Object.defineProperty({ ...node }, "children", {
        enumerable: true,
        get: () => {
          reads += 1;
          return children;
        },
      });
    let tree = counted({ type: "element", tagName: "p", properties: {} }, [
      code("x"),
      { type: "text", value: " を" },
    ]);
    for (let level = 0; level < depth; level++) {
      tree = counted(
        { type: "element", tagName: "blockquote", properties: {} },
        [{ type: "text", value: "\n" }, tree, { type: "text", value: "\n" }],
      );
    }

    insertPhraseBreaks(tree);

    expect(reads).toBeLessThan(depth * 10);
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

    expect(() => insertPhraseBreaks(tree)).not.toThrow();
  });

  test("keeps the levels up to the limit as elements", () => {
    const tree: HastNode = {
      type: "root",
      children: [nestedQuotes(MAX_TREE_DEPTH - 1, LEAF)],
    };

    expect(descend(insertPhraseBreaks(tree), MAX_TREE_DEPTH - 1)?.tagName).toBe(
      "blockquote",
    );
  });

  test("turns what is below the limit into one text", () => {
    const tree: HastNode = {
      type: "root",
      children: [nestedQuotes(MAX_TREE_DEPTH + 20, LEAF)],
    };

    expect(descend(insertPhraseBreaks(tree), MAX_TREE_DEPTH + 1)).toEqual({
      type: "text",
      value: "deep",
    });
  });

  test("does not look through a deep sibling for the edge of a text", () => {
    const tree = paragraph(
      { type: "text", value: "a b" },
      nestedQuotes(10_000, { type: "text", value: "x" }),
    );

    expect(() => insertPhraseBreaks(tree)).not.toThrow();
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
