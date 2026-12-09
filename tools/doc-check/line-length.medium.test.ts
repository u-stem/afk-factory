import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import {
  lineViolations,
  MAX_LINE_LENGTH,
  MAX_SENTENCES_PER_LINE,
} from "./line-length";

// 文書の行が、長すぎず、2文以上を含まないことを確かめる。
// 対象は、CLAUDE.md、README.md、docs/ と templates/ の下の Markdown。作業用の docs/superpowers/ は除く。
// 決まりは CLAUDE.md の「文書」にある。検査の決まりと限界は docs/development/testing.md の「文書の行」にある。

const REPO_ROOT = join(import.meta.dir, "..", "..");

const WORKING_DOCS = "docs/superpowers/";

// 失敗したときに、上限と直し方を示す。決まりの本文は CLAUDE.md の「文書」にある。
const HOW_TO_FIX = `Limit: ${MAX_LINE_LENGTH} characters and ${MAX_SENTENCES_PER_LINE} sentence per line. Split a long line into child bullets (see the 文書 section of CLAUDE.md).`;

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

describe("the documents", () => {
  test.each(documents.map((file) => [file]))(
    "%s has no long line and no line of several sentences",
    (file) => {
      const violations = lineViolations(texts.get(file) ?? "").map(
        ({ line, length, sentences }) =>
          `${file}:${line} (${length} characters, ${sentences} sentences)`,
      );

      expect(violations, HOW_TO_FIX).toEqual([]);
    },
  );
});

describe("CLAUDE.md", () => {
  test("states the same limits as the guard", () => {
    expect(texts.get("CLAUDE.md")).toContain(
      `1行には、${MAX_SENTENCES_PER_LINE}文だけを書き、${MAX_LINE_LENGTH}文字以内にする`,
    );
  });
});
