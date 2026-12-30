import { describe, expect, test } from "bun:test";

import {
  filesAddingHidden,
  isTextFile,
} from "@/server/domain/hidden-additions";

// 1つのファイルの節。`lines` は、先頭の印を付けたままの、hunk の行である。
function section(path: string, ...lines: readonly string[]): string {
  const count = (mark: string) =>
    lines.filter((line) => !line.startsWith(mark)).length;
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${count("+")} +1,${count("-")} @@`,
    ...lines,
    "",
  ].join("\n");
}

describe("filesAddingHidden", () => {
  test("returns the file whose added line has a hidden character", () => {
    const diff =
      section("src/a.ts", "+const a = 1;") +
      section("src/b.ts", " same", "+const b = `\u{e0100}`;");

    expect(filesAddingHidden(diff)).toEqual(["src/b.ts"]);
  });

  test("returns a file once, however many characters it adds", () => {
    expect(
      filesAddingHidden(section("src/a.ts", "+a\u200b", "+b\u202e")),
    ).toEqual(["src/a.ts"]);
  });

  test.each([
    ["a line that was there before", section("a.ts", " a\u200b", "+b")],
    ["a removed line", section("a.ts", "-a\u200b", "+a")],
    [
      "a first line that keeps its byte order mark",
      section("a.cs", "-\ufeffusing A;", "+\ufeffusing B;"),
    ],
    [
      "a line that moved to another file",
      section("new.ts", "+a\u200b") + section("old.ts", "-a\u200b"),
    ],
    ["lines that end with CRLF", section("a.ts", "+a\r", "+b\r")],
    ["an emoji", section("a.md", "+\u2764\ufe0f")],
  ])("returns nothing for %s", (_case, diff) => {
    expect(filesAddingHidden(diff)).toEqual([]);
  });

  test.each([
    [
      "another file dropped the same character from another line",
      section("a.ts", "+run(a\u202e);") + section("z.test.ts", "-x\u202ey"),
      ["a.ts"],
    ],
    [
      "another file keeps its byte order mark",
      section("a.ts", "+run(a\ufeff);") +
        section("z.cs", "-\ufeffusing A;", "+\ufeffusing B;"),
      ["a.ts"],
    ],
    [
      "the same file keeps its byte order mark",
      section("a.cs", "-\ufeffusing A;", "+\ufeffusing B;", "+run(a\ufeff);"),
      ["a.cs"],
    ],
    [
      "a moved line was already used up",
      section("a.ts", "+x\u200b", "+y\u200b") + section("b.ts", "-x\u200b"),
      ["a.ts"],
    ],
  ])("returns the file when %s", (_case, diff, expected) => {
    expect(filesAddingHidden(diff)).toEqual(expected);
  });

  test.each([
    [
      "a new file that starts with a byte order mark",
      section("a.cs", "+\ufeffusing A;"),
    ],
    [
      "a line that was edited around the character",
      section("a.md", "-a\u200bb", "+a\u200bc"),
    ],
    [
      "a line that was only indented",
      section("a.ts", "+x") + section("b.ts", "-a\u200b", "+  a\u200b"),
    ],
  ])("returns nothing for %s", (_case, diff) => {
    expect(filesAddingHidden(diff)).toEqual([]);
  });

  test("returns the file when a distant line of it dropped the same character", () => {
    const diff = [
      "--- a/a.ts",
      "+++ b/a.ts",
      "@@ -3 +2,0 @@",
      "-// old \u202e",
      "@@ -40,0 +40 @@",
      "+run(a\u202e);",
      "",
    ].join("\n");

    expect(filesAddingHidden(diff)).toEqual(["a.ts"]);
  });

  // 前後の空白を除く処理が、長い空白で止まらないことを、テストの時間の上限で確かめる。
  test("reads a line with a long run of spaces at once", () => {
    const line = `+a\u200b${" ".repeat(1_000_000)}b`;

    expect(filesAddingHidden(section("a.ts", line))).toEqual(["a.ts"]);
  });

  test("returns a new file that hides more after its byte order mark", () => {
    expect(filesAddingHidden(section("a.cs", "+\ufeff\u200busing A;"))).toEqual(
      ["a.cs"],
    );
  });

  test("returns the file that adds one more than was removed", () => {
    const diff = section("a.ts", "-a\u200b", "+a\u200b", "+b\u200b");

    expect(filesAddingHidden(diff)).toEqual(["a.ts"]);
  });
});

describe("isTextFile", () => {
  test.each([
    "src/a.ts",
    "a.test.tsx",
    "tools/run.mjs",
    "main.py",
    "script.sh",
    "docs/a.md",
    "docs/a.rst",
    "docs/a.adoc",
    "config.yaml",
    "api/user.proto",
    "types/a.pyi",
    "src/a.cxx",
    "views/a.twig",
    "views/a.cshtml",
    "styles/a.sass",
    "prisma/schema.prisma",
    "infra/prod.tfvars",
    ".terraform.lock.hcl",
    "icon.svg",
    "go.mod",
    "Dockerfile",
    "app/Makefile",
    ".husky/pre-commit",
    "A.TS",
  ])("holds for %s", (path) => {
    expect(isTextFile({ path, newMode: "100644" })).toBe(true);
  });

  test.each([
    "logo.png",
    "font.woff2",
    "bun.lockb",
    "data.sqlite",
    "assets/hero.mesh",
    "LICENSE",
  ])("does not hold for %s", (path) => {
    expect(isTextFile({ path, newMode: "100644" })).toBe(false);
  });

  test.each([
    ["bin/tool", true],
    ["bin/tool.wasm", false],
  ])(
    "tells whether the executable %s has to show as text",
    (path, expected) => {
      expect(isTextFile({ path, newMode: "100755" })).toBe(expected);
    },
  );
});
