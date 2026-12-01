import { describe, expect, test } from "bun:test";

const ARCHITECTURE_RULES = [
  "no-restricted-globals",
  "no-relative-parent-imports",
];

const THIS_FILE = "architecture.medium.test.ts";

// oxlint と eslint の抑止コメントに一致する。
// `rules` のグループには、規則の名前と、その後ろの理由（`--` 以降）が入る。
const DISABLE_DIRECTIVE =
  /(?:oxlint|eslint)-disable(?:-next-line|-line)?(?<rules>[^\n*]*)/g;

function disablesArchitectureRule(source: string): boolean {
  for (const match of source.matchAll(DISABLE_DIRECTIVE)) {
    const rulesAndReason = match.groups?.["rules"] ?? "";
    const rules = (rulesAndReason.split("--")[0] ?? "").trim();
    // 規則の名前が無い抑止は、すべての規則を外す。
    if (rules === "") return true;
    if (ARCHITECTURE_RULES.some((rule) => rules.includes(rule))) return true;
  }
  return false;
}

function listSourceFiles(): string[] {
  const glob = new Bun.Glob("**/*.{ts,tsx,mts,cts}");
  return Array.from(glob.scanSync({ cwd: import.meta.dir, dot: true }));
}

// oxlint と eslint の設定ファイルと ignore ファイルの名前に、パスの最後の要素で一致する。
const LINT_CONFIG_NAME =
  /^(?:\.oxlintrc\.jsonc?|oxlint\.config\.[cm]?[jt]s|\.eslintignore)$/;

function isLintConfigFile(path: string): boolean {
  return LINT_CONFIG_NAME.test(path.split("/").pop() ?? "");
}

const REPOSITORY_ROOT = `${import.meta.dir}/..`;

// 追跡中と、追跡していないが無視もされていないファイル。
// node_modules や作業用の文書は .gitignore で外れる。
function listRepositoryFiles(): string[] {
  const result = Bun.spawnSync(
    ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
    { cwd: REPOSITORY_ROOT },
  );
  return result.stdout.toString().split("\n").filter(Boolean);
}

// lint の設定は、リポジトリ直下の .oxlintrc.json だけに置く。
// oxlint は設定ファイルを自動で探すので、入れ子の設定や .eslintignore があると、
// 層の規則が黙って外れてしまう。
function listLintConfigFiles(): string[] {
  return listRepositoryFiles().filter(isLintConfigFile).sort();
}

const TEST_FILE = /\.test\.[cm]?tsx?$/;

function listTestFiles(): string[] {
  return listRepositoryFiles()
    .filter((path) => TEST_FILE.test(path))
    .sort();
}

type TestSize = "small" | "medium";

// サイズは Google のテストサイズに従う。定義は docs/testing.md にある。
const SIZED_TEST_FILE = /\.(?<size>small|medium)\.test\.[cm]?tsx?$/;

function testSizeOf(path: string): TestSize | undefined {
  const size = SIZED_TEST_FILE.exec(path)?.groups?.["size"];
  return size === "small" || size === "medium" ? size : undefined;
}

// small のテストで禁じる入出力。
// ソースを文字列として探すだけなので、import した製品のコードを経由した入出力は見つけられない。
const IO_PATTERNS: ReadonlyArray<readonly [name: string, pattern: RegExp]> = [
  ["file system module", /["'](?:node:)?fs(?:\/promises)?["']/],
  ["process module", /["'](?:node:)?child_process["']/],
  ["network module", /["'](?:node:)?(?:net|http|https|http2|dgram|tls)["']/],
  ["bun:sqlite", /["']bun:sqlite["']/],
  [
    "Bun I/O API",
    /\bBun\.(?:file|write|spawn|spawnSync|Glob|serve|connect|listen|udpSocket)\b|\bBun\.\$/,
  ],
  ["fetch", /\bfetch\s*\(/],
  ["WebSocket", /\bnew\s+WebSocket\b/],
];

function findIoUsage(source: string): string[] {
  return IO_PATTERNS.filter(([, pattern]) => pattern.test(source)).map(
    ([name]) => name,
  );
}

describe("disablesArchitectureRule", () => {
  test("detects a next-line disable of no-restricted-globals", () => {
    expect(
      disablesArchitectureRule(
        "// oxlint-disable-next-line no-restricted-globals -- reason",
      ),
    ).toBe(true);
  });

  test("detects a blanket block disable", () => {
    expect(disablesArchitectureRule("/* oxlint-disable */")).toBe(true);
  });

  test("detects an eslint-style disable of the relative import rule", () => {
    expect(
      disablesArchitectureRule(
        "// eslint-disable-line import/no-relative-parent-imports",
      ),
    ).toBe(true);
  });

  test("treats a directive with only a reason as a blanket disable", () => {
    expect(
      disablesArchitectureRule("// oxlint-disable-next-line -- reason"),
    ).toBe(true);
  });

  test("detects an architecture rule inside a comma-separated list", () => {
    expect(
      disablesArchitectureRule(
        "// oxlint-disable-next-line eqeqeq, no-restricted-globals -- reason",
      ),
    ).toBe(true);
  });

  test("ignores a disable of an unrelated rule", () => {
    expect(
      disablesArchitectureRule(
        "// oxlint-disable-next-line typescript/consistent-type-assertions -- reason",
      ),
    ).toBe(false);
  });

  test("ignores a rule name that appears only in the reason", () => {
    expect(
      disablesArchitectureRule(
        "// oxlint-disable-next-line eqeqeq -- unrelated to no-restricted-globals",
      ),
    ).toBe(false);
  });
});

describe("isLintConfigFile", () => {
  test("detects a nested .oxlintrc.jsonc", () => {
    expect(isLintConfigFile("src/server/.oxlintrc.jsonc")).toBe(true);
  });

  test("detects an oxlint.config.ts file", () => {
    expect(isLintConfigFile("src/x/oxlint.config.ts")).toBe(true);
  });

  test("detects an .eslintignore file", () => {
    expect(isLintConfigFile(".eslintignore")).toBe(true);
  });

  test("ignores an ordinary source file", () => {
    expect(isLintConfigFile("src/x/config.ts")).toBe(false);
  });
});

describe("testSizeOf", () => {
  test.each<[string, string, TestSize]>([
    ["small", "src/x/a.small.test.ts", "small"],
    ["medium", "tools/x/a.medium.test.ts", "medium"],
    ["small tsx", "src/x/a.small.test.tsx", "small"],
  ])("reads the size from the file name (%s)", (_case, path, size) => {
    expect(testSizeOf(path)).toBe(size);
  });

  test.each([
    ["no size", "src/x/a.test.ts"],
    ["size word as the whole name", "src/x/small.test.ts"],
  ])("finds no size in an unsized file name (%s)", (_case, path) => {
    expect(testSizeOf(path)).toBeUndefined();
  });
});

describe("findIoUsage", () => {
  test.each([
    [
      "node:fs",
      'import { readFileSync } from "node:fs";',
      "file system module",
    ],
    [
      "fs/promises",
      'import { readFile } from "fs/promises";',
      "file system module",
    ],
    [
      "child_process",
      'import { spawn } from "node:child_process";',
      "process module",
    ],
    ["node:http", 'import http from "node:http";', "network module"],
    ["bun:sqlite", 'import { Database } from "bun:sqlite";', "bun:sqlite"],
    ["Bun.file", 'await Bun.file("a.txt").text();', "Bun I/O API"],
    ["Bun.spawnSync", 'Bun.spawnSync(["git", "status"]);', "Bun I/O API"],
    ["Bun shell", "await Bun.$`ls`;", "Bun I/O API"],
    ["fetch", 'await fetch("http://127.0.0.1/");', "fetch"],
  ])("detects an I/O API (%s)", (_case, source, usage) => {
    expect(findIoUsage(source)).toEqual([usage]);
  });

  test.each([
    ["name starting with fetch", "fetchItems();"],
    ["node:path", 'import { join } from "node:path";'],
  ])("ignores code without I/O (%s)", (_case, source) => {
    expect(findIoUsage(source)).toEqual([]);
  });
});

describe("repository", () => {
  test("lint settings live only in the root .oxlintrc.json", () => {
    expect(listLintConfigFiles()).toEqual([".oxlintrc.json"]);
  });

  test("no source file disables an architecture rule", async () => {
    const offenders: string[] = [];
    for (const path of listSourceFiles()) {
      if (path === THIS_FILE) continue;
      const source = await Bun.file(`${import.meta.dir}/${path}`).text();
      if (disablesArchitectureRule(source)) offenders.push(path);
    }
    expect(offenders).toEqual([]);
  });

  test("every test file declares its size", () => {
    const unsized = listTestFiles().filter(
      (path) => testSizeOf(path) === undefined,
    );
    expect(unsized).toEqual([]);
  });

  test("small tests use no files, processes, or network", async () => {
    const offenders: string[] = [];
    for (const path of listTestFiles()) {
      if (testSizeOf(path) !== "small") continue;
      const source = await Bun.file(`${REPOSITORY_ROOT}/${path}`).text();
      for (const usage of findIoUsage(source)) {
        offenders.push(`${path}: ${usage}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
