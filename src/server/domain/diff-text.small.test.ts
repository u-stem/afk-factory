import { describe, expect, test } from "bun:test";

import {
  diffForFile,
  filesCoveredBy,
  pageOfText,
} from "@/server/domain/diff-text";

const EDIT_A = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 1111111..2222222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1 +1 @@",
  "-old a",
  "+new a",
  "",
].join("\n");

const EDIT_B = [
  "diff --git a/src/b.ts b/src/b.ts",
  "index 3333333..4444444 100644",
  "--- a/src/b.ts",
  "+++ b/src/b.ts",
  "@@ -1 +1 @@",
  "-old b",
  "+new b",
  "",
].join("\n");

describe("diffForFile", () => {
  test("returns the section of the file", () => {
    expect(diffForFile(EDIT_A + EDIT_B, "src/b.ts")).toBe(EDIT_B);
  });

  test("returns null when no section matches", () => {
    expect(diffForFile(EDIT_A + EDIT_B, "src/c.ts")).toBeNull();
  });

  test("returns null for an empty diff", () => {
    expect(diffForFile("", "src/a.ts")).toBeNull();
  });

  test("ignores text before the first section", () => {
    expect(diffForFile(`preamble\n${EDIT_A}`, "src/a.ts")).toBe(EDIT_A);
  });

  test("does not match a part of a path", () => {
    expect(diffForFile(EDIT_A, "a.ts")).toBeNull();
  });

  test("does not match a path with a different case", () => {
    expect(diffForFile(EDIT_A, "SRC/a.ts")).toBeNull();
  });

  test("does not take a hunk line that looks like a header for a section", () => {
    const tricky = [
      "diff --git a/doc.md b/doc.md",
      "--- a/doc.md",
      "+++ b/doc.md",
      "@@ -1,2 +1,2 @@",
      "--- a/other.md",
      "+++ b/other.md",
      "",
    ].join("\n");

    expect(diffForFile(tricky, "other.md")).toBeNull();
  });

  test("returns the last section that has no trailing newline", () => {
    const last = EDIT_B.trimEnd();

    expect(diffForFile(EDIT_A + last, "src/b.ts")).toBe(last);
  });

  describe("a rename", () => {
    const RENAME = [
      "diff --git a/old name.ts b/new name.ts",
      "similarity index 100%",
      "rename from old name.ts",
      "rename to new name.ts",
      "",
    ].join("\n");

    test.each([
      ["the old path", "old name.ts"],
      ["the new path", "new name.ts"],
    ])("matches %s", (_case, path) => {
      expect(diffForFile(EDIT_A + RENAME, path)).toBe(RENAME);
    });

    test("matches the new path of a rename with edits", () => {
      const edited = [
        "diff --git a/x.ts b/y.ts",
        "similarity index 80%",
        "rename from x.ts",
        "rename to y.ts",
        "--- a/x.ts",
        "+++ b/y.ts",
        "@@ -1 +1 @@",
        "-a",
        "+b",
        "",
      ].join("\n");

      expect(diffForFile(EDIT_A + edited, "y.ts")).toBe(edited);
    });

    test("matches the copied path", () => {
      const copy = [
        "diff --git a/x.ts b/z.ts",
        "similarity index 100%",
        "copy from x.ts",
        "copy to z.ts",
        "",
      ].join("\n");

      expect(diffForFile(copy, "z.ts")).toBe(copy);
    });
  });

  describe("paths with spaces", () => {
    const SPACED = [
      "diff --git a/dir b/file.txt b/dir b/file.txt",
      "index 1111111..2222222 100644",
      "--- a/dir b/file.txt",
      "+++ b/dir b/file.txt",
      "@@ -1 +1 @@",
      "-a",
      "+b",
      "",
    ].join("\n");

    test("matches the path of the section", () => {
      expect(diffForFile(SPACED, "dir b/file.txt")).toBe(SPACED);
    });

    test("does not match the part after the first ` b/`", () => {
      expect(diffForFile(SPACED, "file.txt")).toBeNull();
    });

    test("cuts the tab that git puts after a path with spaces", () => {
      const tabbed = SPACED.replace(
        "+++ b/dir b/file.txt",
        "+++ b/dir b/file.txt\t",
      ).replace("--- a/dir b/file.txt", "--- a/dir b/file.txt\t");

      expect(diffForFile(tabbed, "dir b/file.txt")).toBe(tabbed);
    });
  });

  describe("an added or a deleted file", () => {
    const ADDED = [
      "diff --git a/new.ts b/new.ts",
      "new file mode 100644",
      "index 0000000..1111111",
      "--- /dev/null",
      "+++ b/new.ts",
      "@@ -0,0 +1 @@",
      "+x",
      "",
    ].join("\n");
    const DELETED = [
      "diff --git a/gone.ts b/gone.ts",
      "deleted file mode 100644",
      "index 1111111..0000000",
      "--- a/gone.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-x",
      "",
    ].join("\n");

    test("matches the path of an added file", () => {
      expect(diffForFile(ADDED + DELETED, "new.ts")).toBe(ADDED);
    });

    test("matches the path of a deleted file", () => {
      expect(diffForFile(ADDED + DELETED, "gone.ts")).toBe(DELETED);
    });

    test("does not match /dev/null", () => {
      expect(diffForFile(ADDED + DELETED, "/dev/null")).toBeNull();
    });
  });

  describe("a section without file lines", () => {
    const BINARY = [
      "diff --git a/logo.png b/logo.png",
      "index 1111111..2222222 100644",
      "Binary files a/logo.png and b/logo.png differ",
      "",
    ].join("\n");

    test("falls back to the header for a binary change", () => {
      expect(diffForFile(EDIT_A + BINARY, "logo.png")).toBe(BINARY);
    });

    test("falls back to the header of a section that is one line", () => {
      expect(diffForFile("diff --git a/empty b/empty", "empty")).toBe(
        "diff --git a/empty b/empty",
      );
    });

    test("falls back to the header for a mode change", () => {
      const mode = [
        "diff --git a/run.sh b/run.sh",
        "old mode 100644",
        "new mode 100755",
        "",
      ].join("\n");

      expect(diffForFile(mode, "run.sh")).toBe(mode);
    });

    test("finds the same path on both sides of a header with spaces and ` b/`", () => {
      const mode = [
        "diff --git a/a b/c b/a b/c",
        "old mode 100644",
        "new mode 100755",
        "",
      ].join("\n");

      expect(diffForFile(mode, "a b/c")).toBe(mode);
    });

    test("does not match half of a header with spaces and ` b/`", () => {
      const mode = [
        "diff --git a/a b/c b/a b/c",
        "old mode 100644",
        "new mode 100755",
        "",
      ].join("\n");

      expect(diffForFile(mode, "c")).toBeNull();
    });

    test("matches nothing in a header whose two sides differ", () => {
      const odd = "diff --git a/x b/y\nold mode 100644\nnew mode 100755\n";

      expect(diffForFile(odd, "x")).toBeNull();
    });

    test("matches nothing in a header whose two sides cannot be the same path", () => {
      const odd = "diff --git a/xx b/x\nold mode 100644\nnew mode 100755\n";

      expect(diffForFile(odd, "xx")).toBeNull();
    });

    test("matches nothing in a header that does not start with a/", () => {
      const odd = "diff --git x/p y/p\nold mode 100644\nnew mode 100755\n";

      expect(diffForFile(odd, "p")).toBeNull();
    });

    test("does not read a binary patch as file lines", () => {
      const patch = [
        "diff --git a/data.bin b/data.bin",
        "index 1111111..2222222 100644",
        "GIT binary patch",
        "literal 4",
        "--- a/evil.bin",
        "",
      ].join("\n");

      expect(diffForFile(patch, "evil.bin")).toBeNull();
    });
  });

  describe("quoted paths", () => {
    test("matches a path that git quotes for non-ASCII characters", () => {
      const quoted = [
        'diff --git "a/\\343\\201\\202.md" "b/\\343\\201\\202.md"',
        "index 1111111..2222222 100644",
        '--- "a/\\343\\201\\202.md"',
        '+++ "b/\\343\\201\\202.md"',
        "@@ -1 +1 @@",
        "-a",
        "+b",
        "",
      ].join("\n");

      expect(diffForFile(quoted, "あ.md")).toBe(quoted);
    });

    test("unquotes escaped quotes, backslashes, tabs and newlines", () => {
      const quoted = [
        'diff --git "a/q\\"\\\\\\t\\n.txt" "b/q\\"\\\\\\t\\n.txt"',
        "old mode 100644",
        "new mode 100755",
        "",
      ].join("\n");

      expect(diffForFile(quoted, 'q"\\\t\n.txt')).toBe(quoted);
    });

    test("matches the quoted path of a rename line", () => {
      const rename = [
        'diff --git "a/\\343\\201\\202.md" b/new.md',
        "similarity index 100%",
        'rename from "\\343\\201\\202.md"',
        "rename to new.md",
        "",
      ].join("\n");

      expect(diffForFile(rename, "あ.md")).toBe(rename);
    });

    test("keeps an escape it does not know as it is", () => {
      const quoted = [
        'diff --git "a/x\\qy" "b/x\\qy"',
        "old mode 100644",
        "new mode 100755",
        "",
      ].join("\n");

      expect(diffForFile(quoted, "x\\qy")).toBe(quoted);
    });

    test("matches nothing in a rename line that is not closed", () => {
      const open = [
        "diff --git a/x b/y",
        'rename from "x',
        "rename to y",
        "",
      ].join("\n");

      expect(diffForFile(open, "x")).toBeNull();
    });

    test("matches nothing in a quoted header that is not closed", () => {
      const open = 'diff --git "a/x b/x\nold mode 100644\nnew mode 100755\n';

      expect(diffForFile(open, "x")).toBeNull();
    });
  });
});

describe("filesCoveredBy", () => {
  const whole = EDIT_A + EDIT_B;
  const range = (start: number, end: number) => ({ start, end });

  test("returns every file of a range that covers the whole diff", () => {
    expect(filesCoveredBy(whole, [range(0, whole.length)])).toEqual([
      "src/a.ts",
      "src/b.ts",
    ]);
  });

  test("leaves out a file whose section ends after the ranges", () => {
    expect(filesCoveredBy(whole, [range(0, EDIT_A.length + 5)])).toEqual([
      "src/a.ts",
    ]);
  });

  test("counts a section that pages read one after another cover", () => {
    const pages = [
      range(EDIT_A.length + 5, whole.length),
      range(0, EDIT_A.length + 5),
    ];
    expect(filesCoveredBy(whole, pages)).toEqual(["src/a.ts", "src/b.ts"]);
  });

  test("leaves out a file whose section began before the ranges", () => {
    expect(
      filesCoveredBy(whole, [range(EDIT_A.length + 5, whole.length)]),
    ).toEqual([]);
  });

  test("does not count the last file for a range of only its last character", () => {
    expect(
      filesCoveredBy(whole, [range(whole.length - 1, whole.length)]),
    ).toEqual([]);
  });

  test("leaves out a file whose section has a gap between the ranges", () => {
    const pages = [
      range(0, EDIT_A.length + 5),
      range(EDIT_A.length + 10, whole.length),
    ];
    expect(filesCoveredBy(whole, pages)).toEqual(["src/a.ts"]);
  });

  test("counts ranges that overlap", () => {
    const pages = [
      range(0, whole.length - 3),
      range(EDIT_A.length, whole.length),
    ];
    expect(filesCoveredBy(whole, pages)).toEqual(["src/a.ts", "src/b.ts"]);
  });

  test("ignores an empty range", () => {
    expect(
      filesCoveredBy(whole, [range(EDIT_A.length, EDIT_A.length)]),
    ).toEqual([]);
  });

  test("returns both paths of a rename once each", () => {
    const rename = [
      "diff --git a/old.ts b/new.ts",
      "similarity index 100%",
      "rename from old.ts",
      "rename to new.ts",
      "",
    ].join("\n");
    expect(
      filesCoveredBy(rename + rename, [range(0, rename.length * 2)]),
    ).toEqual(["old.ts", "new.ts"]);
  });

  describe("a path split into two sections", () => {
    // 種類の変更(ファイルからシンボリックリンクへ)は、消す節と足す節に分かれる。
    const removed = [
      "diff --git a/src/link b/src/link",
      "deleted file mode 100644",
      "--- a/src/link",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-text",
      "",
    ].join("\n");
    const added = [
      "diff --git a/src/link b/src/link",
      "new file mode 120000",
      "--- /dev/null",
      "+++ b/src/link",
      "@@ -0,0 +1 @@",
      "+target",
      "",
    ].join("\n");
    const split = removed + EDIT_B + added;

    test("does not count the path when only its first section is covered", () => {
      expect(
        filesCoveredBy(split, [range(0, removed.length + EDIT_B.length)]),
      ).toEqual(["src/b.ts"]);
    });

    test("does not count the path when only its last section is covered", () => {
      expect(
        filesCoveredBy(split, [
          range(removed.length + EDIT_B.length, split.length),
        ]),
      ).toEqual([]);
    });

    test("counts the path when all its sections are covered", () => {
      expect(
        filesCoveredBy(split, [
          range(0, removed.length),
          range(removed.length + EDIT_B.length, split.length),
        ]),
      ).toEqual(["src/link"]);
    });
  });

  test("returns nothing for text without sections", () => {
    expect(filesCoveredBy("no diff here", [range(0, 12)])).toEqual([]);
  });
});

describe("pageOfText", () => {
  test("returns the first page and the offset of the next", () => {
    expect(pageOfText("abcdefgh", 0, 3)).toEqual({
      text: "abc",
      nextOffset: 3,
      total: 8,
    });
  });

  test("returns a page from the middle", () => {
    expect(pageOfText("abcdefgh", 3, 3)).toEqual({
      text: "def",
      nextOffset: 6,
      total: 8,
    });
  });

  test("returns null as the next offset on the last page", () => {
    expect(pageOfText("abcdefgh", 6, 3)).toEqual({
      text: "gh",
      nextOffset: null,
      total: 8,
    });
  });

  test("returns null as the next offset when the page ends at the end", () => {
    expect(pageOfText("abcdef", 3, 3)).toEqual({
      text: "def",
      nextOffset: null,
      total: 6,
    });
  });

  test("returns an empty page at the end", () => {
    expect(pageOfText("abc", 3, 3)).toEqual({
      text: "",
      nextOffset: null,
      total: 3,
    });
  });

  test("returns an empty page past the end", () => {
    expect(pageOfText("abc", 100, 3)).toEqual({
      text: "",
      nextOffset: null,
      total: 3,
    });
  });

  test("returns an empty page for an empty text", () => {
    expect(pageOfText("", 0, 3)).toEqual({
      text: "",
      nextOffset: null,
      total: 0,
    });
  });

  test("extends a page that would end inside a surrogate pair", () => {
    // "a" と絵文字(2単位)。3単位で切ると、絵文字の途中で切れる。
    expect(pageOfText("a😀b", 0, 2)).toEqual({
      text: "a😀",
      nextOffset: 3,
      total: 4,
    });
  });

  test("makes progress with a page of one unit on a surrogate pair", () => {
    expect(pageOfText("😀b", 0, 1)).toEqual({
      text: "😀",
      nextOffset: 2,
      total: 3,
    });
  });

  test("keeps a pair that ends exactly at the end of the page", () => {
    expect(pageOfText("a😀b", 0, 3)).toEqual({
      text: "a😀",
      nextOffset: 3,
      total: 4,
    });
  });

  test("starts at the pair when the offset points at its second half", () => {
    expect(pageOfText("a😀b", 2, 2)).toEqual({
      text: "😀",
      nextOffset: 3,
      total: 4,
    });
  });

  test("does not extend a page that ends after a lone high surrogate", () => {
    expect(pageOfText("a\ud83db", 0, 2)).toEqual({
      text: "a\ud83d",
      nextOffset: 2,
      total: 3,
    });
  });

  test("keeps a lone high surrogate at the end of the text", () => {
    expect(pageOfText("a\ud83d", 0, 2)).toEqual({
      text: "a\ud83d",
      nextOffset: null,
      total: 2,
    });
  });

  test("walks a text with pairs page by page without losing a unit", () => {
    const text = "😀".repeat(10);
    const pages: string[] = [];
    let offset: number | null = 0;

    while (offset !== null) {
      const page = pageOfText(text, offset, 3);
      pages.push(page.text);
      offset = page.nextOffset;
    }

    expect(pages.join("")).toBe(text);
  });
});
