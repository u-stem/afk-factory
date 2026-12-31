import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { z } from "zod";

// docs/development/dependencies.md が書く、固定した版が、package.json と mise.toml の実際の版と合っているかを確かめる。
// 守るのは、ここに挙げた版だけである。決まりと限界は docs/development/testing.md の「文書の数」にある。

const REPO_ROOT = join(import.meta.dir, "..", "..");

const versions = z.record(z.string(), z.string());
const packageSchema = z.object({
  dependencies: versions,
  devDependencies: versions,
  overrides: versions,
  trustedDependencies: z.array(z.string()),
});
const miseSchema = z.object({ tools: z.object({ bun: z.string() }) });

const pkg = packageSchema.parse(
  await Bun.file(join(REPO_ROOT, "package.json")).json(),
);
const mise = miseSchema.parse(
  Bun.TOML.parse(await Bun.file(join(REPO_ROOT, "mise.toml")).text()),
);
const pinsDoc = await Bun.file(
  join(REPO_ROOT, "docs", "development", "dependencies.md"),
).text();

const dependencies = { ...pkg.dependencies, ...pkg.devDependencies };

// 依存の版。範囲の印(`^` など)を付けず、版そのものを書いて固定している。
function dependencyVersion(name: string): string {
  return dependencies[name] ?? "(not a dependency)";
}

function overrideVersion(name: string): string {
  return pkg.overrides[name] ?? "(not overridden)";
}

test("only lefthook may run a script during the install, as dependencies.md says", () => {
  expect(pkg.trustedDependencies).toEqual(["lefthook"]);
});

describe("the versions that dependencies.md says are pinned", () => {
  test("pins @tanstack/react-router", () => {
    expect(pinsDoc).toContain(
      `- \`@tanstack/react-router\` は ${dependencyVersion("@tanstack/react-router")} に固定している`,
    );
  });

  test("pins @git-diff-view/react", () => {
    expect(pinsDoc).toContain(
      `- \`@git-diff-view/react\` と \`@git-diff-view/file\` は ${dependencyVersion("@git-diff-view/react")} に固定している`,
    );
  });

  test.each(["@stryker-mutator/core", "@hughescr/stryker-bun-runner"])(
    "pins %s",
    (name) => {
      expect(pinsDoc).toContain(
        `- \`${name}\` は ${dependencyVersion(name)} に固定している`,
      );
    },
  );

  test("pins @git-diff-view/file to the version of @git-diff-view/react", () => {
    expect(dependencyVersion("@git-diff-view/file")).toBe(
      dependencyVersion("@git-diff-view/react"),
    );
  });

  test.each([
    ["esbuild", "- esbuild は、`package.json` の `overrides` で"],
    [
      "postcss-selector-parser",
      "- postcss-selector-parser は、`package.json` の `overrides` で",
    ],
    ["glob", "- glob は、`package.json` の `overrides` で"],
    ["domutils", "- domutils は、`package.json` の `overrides` で"],
    ["minimatch", "- minimatch は、`package.json` の `overrides` で"],
    ["qs", "- qs は、`package.json` の `overrides` で"],
  ])("pins the override of %s", (name, lead) => {
    expect(pinsDoc).toContain(
      `${lead} ${overrideVersion(name ?? "")} に固定している`,
    );
  });

  // 版は、固定の説明の後ろの行にも繰り返し出る。範囲の話の行も、同じ版を言う。
  test.each([
    ["esbuild", "", " は drizzle-kit 自身の範囲"],
    ["esbuild", "", " は tsx（"],
    ["postcss-selector-parser", "", " は @tailwindcss/typography 自身の指定"],
    ["glob", "glob ", " は minimatch 11 を引き込む"],
    ["glob", "", " は textlint 自身の指定"],
    ["domutils", "", " は css-select 7 自身の指定"],
    ["domutils", "", " は htmlparser2 10.1.0 自身の指定"],
    ["minimatch", "", " は @stryker-mutator/core 自身の指定"],
    ["minimatch", "", " は glob 15 自身の指定"],
    ["qs", "", " は typed-rest-client 自身の指定"],
  ])(
    "repeats the override of %s in the line that says %s%s",
    (name, lead, tail) => {
      expect(pinsDoc).toContain(
        `  - ${lead}${overrideVersion(name ?? "")}${tail}`,
      );
    },
  );

  test("keeps the version of @types/bun equal to the Bun of mise.toml", () => {
    expect(dependencyVersion("@types/bun")).toBe(mise.tools.bun);
  });
});
