import { describe, expect, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  containsSymbol,
  headingAnchors,
  headingTitles,
  linkReferences,
  pathReferences,
  ROOT_FILES,
  sectionReferences,
  symbolReferences,
} from "./references";

// 文書が名指すパス、シンボル、リンクが、リポジトリに残っているかを確かめる。
// 対象は、CLAUDE.md、README.md、docs/ と templates/ の下の Markdown。作業用の docs/superpowers/ は除く。
// 決まりと限界は docs/development/testing.md の「文書の指す先」にある。

const REPO_ROOT = join(import.meta.dir, "..", "..");

const WORKING_DOCS = "docs/superpowers/";

// 文書が名指すが、確かめない先。`/` で終わる項目はそのフォルダの下すべて、ほかは完全に一致するものだけ。
// - 作業用の文書の置き場は .gitignore で除外しているので、clone には無い。
// - `tools/list` は、MCP のメソッド名で、パスではない。
const UNCHECKED_PATHS = [WORKING_DOCS, "tools/list"];

function isUnchecked(path: string): boolean {
  return UNCHECKED_PATHS.some((entry) =>
    entry.endsWith("/") ? path.startsWith(entry) : path === entry,
  );
}

const documents = [
  "CLAUDE.md",
  "README.md",
  ...Array.from(new Bun.Glob("docs/**/*.md").scanSync({ cwd: REPO_ROOT })),
  ...Array.from(new Bun.Glob("templates/**/*.md").scanSync({ cwd: REPO_ROOT })),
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

describe("the root file list", () => {
  test.each(ROOT_FILES.map((file) => [file]))("%s exists", (file) => {
    expect(isFile(file)).toBe(true);
  });
});

describe("the documents", () => {
  test.each(documents.map((file) => [file]))(
    "%s names only paths that exist",
    (file) => {
      const missing = pathReferences(textOf(file)).filter(
        (path) => !isUnchecked(path) && !existsSync(join(REPO_ROOT, path)),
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
        if (!containsSymbol(code, symbol)) missing.push(`${symbol} in ${path}`);
      }

      expect(missing).toEqual([]);
    },
  );

  test.each(documents.map((file) => [file]))(
    "%s links only to files that exist",
    (file) => {
      const missing = linkReferences(textOf(file))
        .filter(({ target }) => target !== "")
        .map(({ target }) => join(dirname(file), target))
        .filter((path) => !existsSync(join(REPO_ROOT, path)));

      expect(missing).toEqual([]);
    },
  );

  test.each(documents.map((file) => [file]))(
    "%s links only to headings that exist",
    (file) => {
      const missing = linkReferences(textOf(file)).flatMap(
        ({ target, anchor }) => {
          if (anchor === undefined) return [];
          const path = target === "" ? file : join(dirname(file), target);
          if (!path.endsWith(".md") || !isFile(path)) return [];
          const anchors = headingAnchors(texts.get(path) ?? "");
          return anchors.includes(anchor) ? [] : [`${path}#${anchor}`];
        },
      );

      expect(missing).toEqual([]);
    },
  );
});

describe("the documents map", () => {
  const MAP = "docs/README.md";
  const mapped = new Set(
    linkReferences(textOf(MAP))
      .filter(({ target }) => target !== "")
      .map(({ target }) => join(dirname(MAP), target)),
  );
  // 地図の外に置く文書は、地図そのものだけ。作業用の文書は、documents から除いてある。
  const mappable = documents.filter(
    (file) => file.startsWith("docs/") && file !== MAP,
  );

  test("has documents to check", () => {
    expect(mappable).not.toEqual([]);
  });

  test("links every document under docs/", () => {
    const unlinked = mappable
      .filter((file) => !mapped.has(file))
      .map((file) => `${file} is not linked from ${MAP}. Add it to the map.`);

    expect(unlinked).toEqual([]);
  });
});

// コードのコメントが指す、文書の見出し。対象は `src/` と `tools/` の、この検査の外のコード。
const codeFiles = [
  ...new Bun.Glob("src/**/*.{ts,tsx,css}").scanSync({ cwd: REPO_ROOT }),
  ...new Bun.Glob("tools/**/*.ts").scanSync({ cwd: REPO_ROOT }),
]
  .filter((file) => !file.startsWith("tools/doc-check/"))
  .sort();

describe("the code comments", () => {
  test("point only at headings that exist", async () => {
    const missing: string[] = [];
    for (const file of codeFiles) {
      const code = await Bun.file(join(REPO_ROOT, file)).text();
      for (const { path, heading } of sectionReferences(code)) {
        const titles = headingTitles(texts.get(path) ?? "");
        if (!titles.includes(heading)) {
          missing.push(`${file}: ${path} の「${heading}」`);
        }
      }
    }

    expect(missing).toEqual([]);
  });
});
