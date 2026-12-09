import { describe, expect, test } from "bun:test";

import {
  containsSymbol,
  headingAnchors,
  headingTitles,
  linkReferences,
  pathReferences,
  sectionReferences,
  symbolReferences,
} from "./references";

describe("pathReferences", () => {
  test("returns a backticked path that starts with a repository folder", () => {
    expect(pathReferences("See `src/server/main.ts` for it.")).toEqual([
      "src/server/main.ts",
    ]);
  });

  test.each([
    ["tools", "tools/dev/main.ts"],
    ["docs", "docs/README.md"],
    ["bin", "bin/afkctl"],
    [".github", ".github/workflows/ci.yml"],
    ["templates", "templates/product-extension/README.md"],
  ])("accepts the %s folder", (_case, path) => {
    expect(pathReferences(`\`${path}\``)).toEqual([path]);
  });

  test("returns the paths in document order", () => {
    expect(pathReferences("`docs/a.md` and `src/b.ts`")).toEqual([
      "docs/a.md",
      "src/b.ts",
    ]);
  });

  test("ignores a path that is not in backticks", () => {
    expect(pathReferences("See src/server/main.ts for it.")).toEqual([]);
  });

  test("ignores a backticked word that is not a repository path", () => {
    expect(pathReferences("Run `bun test` and open `notes.md`.")).toEqual([]);
  });

  test("ignores a command that starts with a repository path", () => {
    expect(pathReferences("`tools/dev/main.ts --flag`")).toEqual([]);
  });

  test.each([
    ["glob", "`src/**/*.test.ts`"],
    ["placeholder", "`docs/<name>.md`"],
    ["route parameter", "`src/:id`"],
  ])("skips a %s path", (_case, text) => {
    expect(pathReferences(text)).toEqual([]);
  });

  test.each([
    ["line number", "`src/a.ts:12`"],
    ["line range", "`src/a.ts:12-30`"],
    ["line anchor", "`src/a.ts#L12`"],
    ["line range anchor", "`src/a.ts#L12-L30`"],
  ])("drops a %s suffix", (_case, text) => {
    expect(pathReferences(text)).toEqual(["src/a.ts"]);
  });

  test.each([
    ["backtick", ["```ts", "// `src/gone.ts`", "```", "`src/here.ts`"]],
    ["tilde", ["~~~", "`src/gone.ts`", "~~~", "`src/here.ts`"]],
    ["indented", ["  ```", "`src/gone.ts`", "  ```", "`src/here.ts`"]],
    ["longer closing", ["```", "`src/gone.ts`", "```` ", "`src/here.ts`"]],
  ])("ignores a path inside a %s fence", (_case, lines) => {
    expect(pathReferences(lines.join("\n"))).toEqual(["src/here.ts"]);
  });

  test("keeps reading inside a fence that a shorter fence does not close", () => {
    const lines = ["````", "```", "`src/gone.ts`", "````", "`src/here.ts`"];

    expect(pathReferences(lines.join("\n"))).toEqual(["src/here.ts"]);
  });

  test("keeps a folder path with a trailing slash", () => {
    expect(pathReferences("`docs/ui/images/`")).toEqual(["docs/ui/images/"]);
  });

  test("finds a path after a double-backtick span", () => {
    expect(pathReferences("`` `x` `` and `src/gone.ts`")).toEqual([
      "src/gone.ts",
    ]);
  });

  test("reads a path in a double-backtick span", () => {
    expect(pathReferences("`` src/a.ts ``")).toEqual(["src/a.ts"]);
  });

  test("accepts a root-level file in the list", () => {
    expect(pathReferences("Edit `package.json`.")).toEqual(["package.json"]);
  });

  test("ignores a bare word that is not in the root file list", () => {
    expect(pathReferences("Edit `config.json`.")).toEqual([]);
  });
});

describe("symbolReferences", () => {
  test("returns the symbol that follows a path with の", () => {
    expect(
      symbolReferences("`src/shared/run-labels.ts` の `stallReasonText`"),
    ).toEqual([
      { path: "src/shared/run-labels.ts", symbol: "stallReasonText" },
    ]);
  });

  test("accepts の without spaces around it", () => {
    expect(symbolReferences("`src/a.ts`の`A`")).toEqual([
      { path: "src/a.ts", symbol: "A" },
    ]);
  });

  test("drops trailing parentheses from the symbol", () => {
    expect(symbolReferences("`src/a.ts` の `run()`")).toEqual([
      { path: "src/a.ts", symbol: "run" },
    ]);
  });

  test("drops a line suffix from the path", () => {
    expect(symbolReferences("`src/a.ts:12` の `A`")).toEqual([
      { path: "src/a.ts", symbol: "A" },
    ]);
  });

  test("ignores a symbol that follows a name that is not a repository path", () => {
    expect(symbolReferences("`foo.ts` の `bar`")).toEqual([]);
  });

  test("ignores a symbol after a placeholder path", () => {
    expect(symbolReferences("`src/*.ts` の `bar`")).toEqual([]);
  });

  test("ignores a quoted section name that is not in backticks", () => {
    expect(symbolReferences("`docs/ui/principles.md` の「残す画像」")).toEqual(
      [],
    );
  });

  test("returns every reference in the text", () => {
    const markdown = "`src/a.ts` の `A`、`tools/b.ts` の `B`";

    expect(symbolReferences(markdown)).toEqual([
      { path: "src/a.ts", symbol: "A" },
      { path: "tools/b.ts", symbol: "B" },
    ]);
  });
});

describe("containsSymbol", () => {
  test("finds an identifier as a whole word", () => {
    expect(
      containsSymbol("export const FAILURE_TEXTS = {}", "FAILURE_TEXTS"),
    ).toBe(true);
  });

  test.each([
    ["prefix", "FAILURE_TEXTS_EXTRA"],
    ["suffix", "OLD_FAILURE_TEXTS"],
    ["dollar suffix", "FAILURE_TEXTS$"],
  ])("does not match an identifier inside a longer one (%s)", (_case, code) => {
    expect(containsSymbol(code, "FAILURE_TEXTS")).toBe(false);
  });

  test("finds a symbol that is not an identifier by plain text", () => {
    expect(containsSymbol("call Math.max here", "Math.max")).toBe(true);
  });
});

describe("linkReferences", () => {
  test("returns the target of a relative link", () => {
    expect(linkReferences("[x](./a.md)")).toEqual([
      { target: "./a.md", anchor: undefined },
    ]);
  });

  test("splits the anchor from the target", () => {
    expect(linkReferences("[x](../b/c.md#top)")).toEqual([
      { target: "../b/c.md", anchor: "top" },
    ]);
  });

  test("returns an empty target for a link to a heading in the same file", () => {
    expect(linkReferences("[x](#top)")).toEqual([
      { target: "", anchor: "top" },
    ]);
  });

  test("reads an image", () => {
    expect(linkReferences("![alt](./images/a.webp)")).toEqual([
      { target: "./images/a.webp", anchor: undefined },
    ]);
  });

  test("reads a link with a title", () => {
    expect(linkReferences('[x](./a.md "title")')).toEqual([
      { target: "./a.md", anchor: undefined },
    ]);
  });

  test("reads an img src attribute", () => {
    expect(linkReferences('<img src="./images/a.webp" width="200">')).toEqual([
      { target: "./images/a.webp", anchor: undefined },
    ]);
  });

  test.each([
    ["web", "[x](https://example.com/a)"],
    ["mailto", "[x](mailto:a@example.com)"],
    ["root-relative", "[x](/api/items)"],
  ])("ignores a %s link", (_case, text) => {
    expect(linkReferences(text)).toEqual([]);
  });

  test("ignores a link inside a code span", () => {
    expect(linkReferences("write `[x](./a.md)` like this")).toEqual([]);
  });

  test("ignores a link inside a fence", () => {
    expect(linkReferences(["```", "[x](./a.md)", "```"].join("\n"))).toEqual(
      [],
    );
  });
});

describe("headingAnchors", () => {
  test("lowercases and joins words with hyphens", () => {
    expect(headingAnchors("## Commit and PR")).toEqual(["commit-and-pr"]);
  });

  test("keeps Japanese letters and drops punctuation", () => {
    expect(headingAnchors("## 失敗と止まり方（再開）")).toEqual([
      "失敗と止まり方再開",
    ]);
  });

  test("drops backticks around code in a heading", () => {
    expect(headingAnchors("### `bun dev` の起動")).toEqual(["bun-dev-の起動"]);
  });

  test("numbers a repeated heading", () => {
    expect(headingAnchors("## A\n\n## A\n")).toEqual(["a", "a-1"]);
  });

  test("ignores a heading-like line inside a fence", () => {
    expect(headingAnchors(["```", "# not", "```", "# yes"].join("\n"))).toEqual(
      ["yes"],
    );
  });
});

describe("sectionReferences", () => {
  test("returns the document and the heading that a comment points at", () => {
    expect(
      sectionReferences("// see docs/ui/detail.md の「知らせの帯」."),
    ).toEqual([{ path: "docs/ui/detail.md", heading: "知らせの帯" }]);
  });

  test("accepts a backticked path", () => {
    expect(sectionReferences("`docs/a/b.md` の「見出し」")).toEqual([
      { path: "docs/a/b.md", heading: "見出し" },
    ]);
  });

  test("drops backticks inside the heading", () => {
    expect(sectionReferences("docs/a.md の「`layout` と `layoutId`」")).toEqual(
      [{ path: "docs/a.md", heading: "layout と layoutId" }],
    );
  });

  test("ignores a path without a heading", () => {
    expect(sectionReferences("docs/a.md にある")).toEqual([]);
  });
});

describe("headingTitles", () => {
  test("returns the heading texts in order", () => {
    expect(headingTitles("# A\n\ntext\n\n## B `c`\n")).toEqual(["A", "B c"]);
  });

  test("skips a heading inside a code block", () => {
    expect(headingTitles("```\n# not\n```\n## yes\n")).toEqual(["yes"]);
  });
});
