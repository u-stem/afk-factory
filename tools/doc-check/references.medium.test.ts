import { describe, expect, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

import { pathReferences, symbolReferences } from "./references";

// 文書が名指すパスとシンボルが、リポジトリに残っているかを確かめる。
// 対象は、CLAUDE.md、README.md、docs/ の下の Markdown。作業用の docs/superpowers/ は除く。
// 決まりは docs/development/testing.md の「文書の指す先」にある。

const REPO_ROOT = join(import.meta.dir, "..", "..");

const WORKING_DOCS = "docs/superpowers/";

// 文書が名指すが、確かめない先。
// - 作業用の文書の置き場は .gitignore で除外しているので、clone には無い。
// - `tools/list` は、MCP のメソッド名で、パスではない。
const UNCHECKED_PATHS = [WORKING_DOCS, "tools/list"];

const documents = [
  "CLAUDE.md",
  "README.md",
  ...Array.from(new Bun.Glob("docs/**/*.md").scanSync({ cwd: REPO_ROOT })),
]
  .filter((file) => !file.startsWith(WORKING_DOCS))
  .sort();

const texts = new Map(
  await Promise.all(
    documents.map(
      async (file) =>
        [file, await Bun.file(join(REPO_ROOT, file)).text()] as const,
    ),
  ),
);

function textOf(file: string): string {
  return texts.get(file) ?? "";
}

function isFile(path: string): boolean {
  const full = join(REPO_ROOT, path);
  return existsSync(full) && statSync(full).isFile();
}

describe("the documents", () => {
  test.each(documents.map((file) => [file]))(
    "%s names only paths that exist",
    (file) => {
      const missing = pathReferences(textOf(file)).filter(
        (path) =>
          !UNCHECKED_PATHS.some((unchecked) => path.startsWith(unchecked)) &&
          !existsSync(join(REPO_ROOT, path)),
      );

      expect(missing).toEqual([]);
    },
  );

  test.each(documents.map((file) => [file]))(
    "%s names only symbols that occur in the file they point at",
    async (file) => {
      const references = symbolReferences(textOf(file)).filter(({ path }) =>
        isFile(path),
      );
      const missing: string[] = [];
      for (const { path, symbol } of references) {
        const code = await Bun.file(join(REPO_ROOT, path)).text();
        if (!code.includes(symbol)) missing.push(`${symbol} in ${path}`);
      }

      expect(missing).toEqual([]);
    },
  );
});
