import { describe, expect, test } from "bun:test";

import { diffHunks } from "@/server/domain/diff-hunks";

describe("diffHunks", () => {
  test("gives the paths, the start, the heading and the lines of a hunk", () => {
    const diff = [
      "diff --git a/src/a.ts b/src/a.ts",
      "index 1111111..2222222 100644",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -3,2 +4,2 @@ function total() {",
      " a",
      "-b",
      "+c",
      "",
    ].join("\n");

    expect(diffHunks(diff)).toEqual([
      {
        oldPath: "src/a.ts",
        newPath: "src/a.ts",
        newStart: 4,
        heading: "function total() {",
        lines: [" a", "-b", "+c"],
      },
    ]);
  });

  test.each([
    ["added", "--- /dev/null\n+++ b/a.ts\n@@ -0,0 +1 @@\n+x\n", [null, "a.ts"]],
    [
      "deleted",
      "--- a/a.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n",
      ["a.ts", null],
    ],
  ])("tells that a file was %s", (_case, diff, paths) => {
    expect(
      diffHunks(diff).map(({ oldPath, newPath }) => [oldPath, newPath]),
    ).toEqual([paths]);
  });

  test("reads the lines by their number, not by their look", () => {
    const diff = [
      "--- a/a.md",
      "+++ b/a.md",
      "@@ -1,2 +1,2 @@",
      "--- b/other.md",
      "+++ b/other.md",
      " end",
      "@@ -9 +9 @@",
      "-x",
      "\\ No newline at end of file",
      "+y",
      "\\ No newline at end of file",
    ].join("\n");

    expect(
      diffHunks(diff).map(({ newPath, lines }) => [newPath, ...lines]),
    ).toEqual([
      ["a.md", "--- b/other.md", "+++ b/other.md", " end"],
      ["a.md", "-x", "+y"],
    ]);
  });

  test("keeps what is there of a diff that was cut", () => {
    expect(
      diffHunks("--- a/a.ts\n+++ b/a.ts\n@@ -1,9 +1,9 @@\n a")[0]?.lines,
    ).toEqual([" a"]);
  });
});
