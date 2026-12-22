import { describe, expect, test } from "bun:test";

import { changedLinesOf } from "@/server/domain/changed-lines";

function linesOf(diff: readonly string[]) {
  return [...changedLinesOf(diff.join("\n"))].map(([path, lines]) => [
    path,
    [...lines],
  ]);
}

const HEADER = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 1111111..2222222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
];

describe("changedLinesOf", () => {
  test("numbers the added lines as in the file after the change", () => {
    expect(
      linesOf([
        ...HEADER,
        "@@ -10,3 +10,4 @@ function a() {",
        " one",
        "-two",
        "+TWO",
        "+three",
        " four",
      ]),
    ).toEqual([["src/a.ts", [11, 12]]]);
  });

  test("reads every hunk of a file", () => {
    expect(
      linesOf([
        ...HEADER,
        "@@ -1 +1 @@",
        "-a",
        "+b",
        "@@ -20,0 +21,2 @@",
        "+c",
        "+d",
        "",
      ]),
    ).toEqual([["src/a.ts", [1, 21, 22]]]);
  });

  test("reads every file", () => {
    expect(
      linesOf([
        ...HEADER,
        "@@ -1 +1 @@",
        "-a",
        "+b",
        "diff --git a/b.ts b/b.ts",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/b.ts",
        "@@ -0,0 +1,2 @@",
        "+x",
        "+y",
      ]),
    ).toEqual([
      ["src/a.ts", [1]],
      ["b.ts", [1, 2]],
    ]);
  });

  test("does not take a line of a hunk for a header", () => {
    expect(
      linesOf([
        ...HEADER,
        "@@ -1,2 +1,3 @@",
        "--- a/other.ts",
        "+++ b/other.ts",
        "+@@ -1 +90 @@",
        " diff --git a/x b/x",
      ]),
    ).toEqual([["src/a.ts", [1, 2]]]);
  });

  test("does not count the mark of a missing newline", () => {
    expect(
      linesOf([
        ...HEADER,
        "@@ -1 +1,2 @@",
        "-a",
        "\\ No newline at end of file",
        "+a",
        "+b",
        "\\ No newline at end of file",
      ]),
    ).toEqual([["src/a.ts", [1, 2]]]);
  });

  test("turns a quoted path back", () => {
    expect(
      linesOf([
        'diff --git "a/\\346\\227\\245.ts" "b/\\346\\227\\245.ts"',
        '--- "a/\\346\\227\\245.ts"',
        '+++ "b/\\346\\227\\245.ts"',
        "@@ -1 +1 @@",
        "-a",
        "+b",
      ]),
    ).toEqual([["日.ts", [1]]]);
  });

  test("has nothing for a file that only lost lines, or was deleted", () => {
    expect(
      linesOf([
        ...HEADER,
        "@@ -1,2 +1 @@",
        " a",
        "-b",
        "diff --git a/b.ts b/b.ts",
        "deleted file mode 100644",
        "--- a/b.ts",
        "+++ /dev/null",
        "@@ -1 +0,0 @@",
        "-x",
      ]),
    ).toEqual([]);
  });

  test("ignores added lines whose file has no readable name", () => {
    expect(
      linesOf(["diff --git x y", "+++ /dev/null", "@@ -0,0 +1 @@", "+a"]),
    ).toEqual([]);
  });

  test("has nothing for an empty diff", () => {
    expect(linesOf([])).toEqual([]);
  });
});
