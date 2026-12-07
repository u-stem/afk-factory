import { describe, expect, test } from "bun:test";

import { pathReferences, symbolReferences } from "./references";

describe("pathReferences", () => {
  test("returns a backticked path that starts with a repository folder", () => {
    expect(pathReferences("See `src/server/main.ts` for it.")).toEqual([
      "src/server/main.ts",
    ]);
  });

  test.each([
    ["tools", "`tools/dev/main.ts`"],
    ["docs", "`docs/README.md`"],
    ["bin", "`bin/afkctl`"],
    [".github", "`.github/workflows/ci.yml`"],
  ])("accepts the %s folder", (_case, text) => {
    expect(pathReferences(text)).toHaveLength(1);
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
    expect(pathReferences("Run `bun test` and open `README.md`.")).toEqual([]);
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

  test("ignores a path inside a fenced code block", () => {
    const markdown = ["```ts", "// `src/gone.ts`", "```", "`src/here.ts`"].join(
      "\n",
    );

    expect(pathReferences(markdown)).toEqual(["src/here.ts"]);
  });

  test("keeps a folder path with a trailing slash", () => {
    expect(pathReferences("`docs/ui/images/`")).toEqual(["docs/ui/images/"]);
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
