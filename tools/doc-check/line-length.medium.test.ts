import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { lineViolations, MAX_LINE_LENGTH } from "./line-length";

// 文書の行が、長すぎず、2文以上を含まないことを確かめる。
// 対象は、CLAUDE.md、README.md、docs/ の下の Markdown。作業用の docs/superpowers/ は除く。
// 決まりは CLAUDE.md の「文書」にある。検査の決まりと限界は docs/development/testing.md の「文書の行」にある。

const REPO_ROOT = join(import.meta.dir, "..", "..");

const WORKING_DOCS = "docs/superpowers/";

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

describe("the documents", () => {
  test.each(documents.map((file) => [file]))(
    "%s has no long line and no line of several sentences",
    (file) => {
      const violations = lineViolations(texts.get(file) ?? "").map(
        ({ line, length, sentences }) =>
          `${file}:${line} (${length} characters, ${sentences} full stops)`,
      );

      expect(violations).toEqual([]);
    },
  );
});

describe("CLAUDE.md", () => {
  test("states the maximum line length", () => {
    expect(texts.get("CLAUDE.md")).toContain(`${MAX_LINE_LENGTH}文字`);
  });
});
