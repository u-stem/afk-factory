import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { digitUnitViolations } from "./digit-unit-spacing";

// 数と助数詞が、空白を置かずに続けて書かれていることを確かめる(「3時間」「直近2回」「${count}件」)。
// 対象は、文書(README.md、CLAUDE.md、docs/ と templates/ の下の Markdown)と、
// ソース(src/ と tools/ の下の ts、tsx、css、md)と、用語の辞書(prh.yml)。
// 決まりの根拠は docs/development/writing.md の「数と助数詞は続けて書く」にある。
// 検査の決まりと限界は docs/development/testing.md の「数と助数詞のスペース」にある。

const REPO_ROOT = join(import.meta.dir, "..", "..");

// 作業用の文書は、コミットしないので読まない。
const WORKING_DOCS = "docs/superpowers/";

// 失敗したときに、直し方を示す。
const HOW_TO_FIX =
  "Write a number and its counter without a space (3時間, 直近2回, ${count}件). The rule is in docs/development/writing.md.";

// 1か所だけ許す書き方。ファイルと、検査が返す範囲の文字列で指す。理由を1つずつ添える。
// 範囲の文字列は、このファイル自身が検査に当たらないよう、空白を `join` で入れて書く。
const TEXT_ALLOWLIST: readonly {
  readonly file: string;
  readonly text: string;
  readonly reason: string;
}[] = [
  {
    file: "src/client/features/stats/components/trend-chart-view.small.test.tsx",
    text: ["ジ", "2件"].join(" "),
    reason:
      "the spoken line of a chart joins a name and a value with a space, so a name that ends in Japanese meets a count that starts with a number",
  },
  ...[
    "src/client/lib/phrase-breaks.small.test.ts",
    "src/client/lib/phrases.small.test.ts",
  ].flatMap((file) =>
    [
      ["30", "分"],
      ["0", "分"],
    ].map((parts) => ({
      file,
      text: parts.join(" "),
      reason:
        "a sample that keeps a space between a digit and Japanese on purpose; the test checks where a line may break at that space",
    })),
  ),
  ...[
    ["1.5", "倍"],
    ["2", "つ"],
  ].map((parts) => ({
    file: "src/server/domain/markdown-prose.cases.ts",
    text: parts.join(" "),
    reason:
      "an input to the conversion of agent text, checked against the rendering of GitHub; the conversion treats the space of an input as it is",
  })),
  ...[
    ["1.5", "倍"],
    ["の", "1", "秒"],
    ["も", "100", "ミリ秒"],
  ].map((parts) => ({
    file: "src/server/domain/markdown-prose.small.test.ts",
    text: parts.join(" "),
    reason:
      "an input to the conversion of agent text, checked against the rendering of GitHub; the conversion treats the space of an input as it is",
  })),
];

// 読まないファイル。悪い例の見本を書く、検査自身の試験だけである。理由を添える。
const ALLOWLIST: readonly {
  readonly pattern: RegExp;
  readonly reason: string;
}[] = [
  {
    pattern: /^tools\/doc-check\/digit-unit-spacing\.small\.test\.ts$/,
    reason: "this check's own test writes the bad forms as samples",
  },
];

function isAllowed(file: string): boolean {
  return ALLOWLIST.some(({ pattern }) => pattern.test(file));
}

function scan(patterns: readonly string[]): string[] {
  return patterns
    .flatMap((pattern) =>
      Array.from(new Bun.Glob(pattern).scanSync({ cwd: REPO_ROOT })),
    )
    .filter((file) => !file.startsWith(WORKING_DOCS) && !isAllowed(file))
    .sort();
}

const documents = [
  "CLAUDE.md",
  "README.md",
  ...scan(["docs/**/*.md", "templates/**/*.md"]),
];

const sources = [
  "prh.yml",
  ...scan(["src/**/*.{ts,tsx,css,md}", "tools/**/*.{ts,tsx,css,md}"]),
];

async function violationsOf(files: readonly string[]): Promise<string[]> {
  const found = await Promise.all(
    files.map(async (file) =>
      digitUnitViolations(await Bun.file(join(REPO_ROOT, file)).text())
        .filter(
          ({ text }) =>
            !TEXT_ALLOWLIST.some(
              (allowed) => allowed.file === file && allowed.text === text,
            ),
        )
        .map(({ line, column, text }) => `${file}:${line}:${column} ${text}`),
    ),
  );
  return found.flat();
}

describe("the documents", () => {
  test("write a number and its counter without a space", async () => {
    expect(await violationsOf(documents), HOW_TO_FIX).toEqual([]);
  });
});

describe("the sources", () => {
  test("write a number and its counter without a space", async () => {
    expect(await violationsOf(sources), HOW_TO_FIX).toEqual([]);
  });
});
