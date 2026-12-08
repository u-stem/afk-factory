import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import plugin from "./highlight-plugin";

// 入口を、プラグインを通して包んだ中身。
async function bundle(fixture: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, fixture)],
    target: "browser",
    minify: true,
    plugins: [plugin],
  });
  const [output] = result.outputs;
  if (output === undefined) throw new Error("No bundle output");
  return output.text();
}

// 差分の部品が読む色分け。
const DIFF_VIEW = "highlight-plugin.fixture.ts";

// Markdown の本文が使う色分け(src/client/lib/syntax-highlight.ts)。
const MARKDOWN = "markdown-highlight.fixture.ts";

// lowlight の `common` の言語の、highlight.js の定義の名前(`name`)。
// 入口のファイル名や別名の `yml` などは、定義がなくても包みに残るので使わない。
const COMMON_LANGUAGES = [
  "Bash",
  "Diff",
  "GraphQL",
  "JSON",
  "Kotlin",
  "Lua",
  "Markdown",
  "Python",
  "Rust",
  "SQL",
  "TypeScript",
  "YAML",
];

// `all` にあって `common` にない言語。小文字は、`all` の表の鍵として残る。
const UNCOMMON_LANGUAGES = [
  "Haskell",
  "haskell",
  "Elixir",
  "Scala",
  "dockerfile",
  "nginx",
  "vim",
];

describe("highlight plugin", () => {
  test("drops the languages other than YAML", async () => {
    expect((await bundle(DIFF_VIEW)).includes("kotlin")).toBe(false);
  });

  // `YAML` は highlight.js の YAML の定義の名前(`name`)。入口のファイル名の `yml` は、定義がなくても包みに残るので使わない。
  test("keeps the YAML language", async () => {
    expect((await bundle(DIFF_VIEW)).includes("YAML")).toBe(true);
  });
});

describe("markdown highlighter bundle", () => {
  test.each(COMMON_LANGUAGES)("keeps the %s language", async (name) => {
    expect((await bundle(MARKDOWN)).includes(name)).toBe(true);
  });

  test.each(UNCOMMON_LANGUAGES)("drops the %s language", async (name) => {
    expect((await bundle(MARKDOWN)).includes(name)).toBe(false);
  });

  // 全言語(`all`)を入れると、1MB を超える。今は 180KB ほど。
  test("stays far below the size of all the languages", async () => {
    expect((await bundle(MARKDOWN)).length).toBeLessThan(400_000);
  });
});
