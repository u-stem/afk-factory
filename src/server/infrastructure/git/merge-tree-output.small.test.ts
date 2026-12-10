import { describe, expect, test } from "bun:test";

import { parseMergeTreeOutput } from "@/server/infrastructure/git/merge-tree-output";

// この文字列は、git 2.56 の `git merge-tree --write-tree -z` が、実際に返したものである。
// 衝突の種類の名前(`CONFLICT (...)`)を、ここで固定する。git の版が変わって名前が変わったら、解消を断る側に倒れる。
const TREE = "4f1a0d4eaadce1c2fac95e398b27f8e184e08cd7";
// NUL の後に数字が続くと、`\0` は8進のエスケープに読まれる。続く場所では、この定数を使う。
const NUL = "\0";
const BLOB = "01e79c32a8c99c557f0757da7cb6d65b3414466d";

function entry(mode: string, stage: number, path: string): string {
  return `${mode} ${BLOB} ${stage}\t${path}\0`;
}

// 衝突したファイルの一覧と、メッセージの間は、空の1件で区切る。
function output(entries: readonly string[], messages: readonly string[]) {
  return `${TREE}\0${entries.join("")}\0${messages.join("")}`;
}

function message(
  paths: readonly string[],
  type: string,
  text = `${type}\n`,
): string {
  return `${paths.length}\0${paths.map((path) => `${path}\0`).join("")}${type}\0${text}\0`;
}

const AUTO_MERGING = message(["a.txt"], "Auto-merging", "Auto-merging a.txt\n");

describe("parseMergeTreeOutput", () => {
  test("reads the tree of a merge that has no conflict", () => {
    expect(parseMergeTreeOutput(`${TREE}\0`, true)).toEqual({
      kind: "clean",
      tree: TREE,
    });
  });

  test("reads a content conflict", () => {
    const stdout = output(
      [
        entry("100644", 1, "a.txt"),
        entry("100644", 2, "a.txt"),
        entry("100644", 3, "a.txt"),
      ],
      [
        AUTO_MERGING,
        message(
          ["a.txt"],
          "CONFLICT (contents)",
          "CONFLICT (content): Merge conflict in a.txt\n",
        ),
      ],
    );

    expect(parseMergeTreeOutput(stdout, false)).toEqual({
      kind: "conflicts",
      tree: TREE,
      conflicts: [{ kind: "content", paths: ["a.txt"] }],
    });
  });

  test("reads the type of an add/add conflict as a content conflict", () => {
    const stdout = output(
      [entry("100644", 2, "n.txt"), entry("100644", 3, "n.txt")],
      [
        message(["n.txt"], "Auto-merging", "Auto-merging n.txt\n"),
        message(
          ["n.txt"],
          "CONFLICT (contents)",
          "CONFLICT (add/add): Merge conflict in n.txt\n",
        ),
      ],
    );

    expect(parseMergeTreeOutput(stdout, false)).toMatchObject({
      conflicts: [{ kind: "content", paths: ["n.txt"] }],
    });
  });

  test("reads a modify/delete conflict", () => {
    const stdout = output(
      [entry("100644", 1, "a.txt"), entry("100644", 2, "a.txt")],
      [
        message(
          ["a.txt"],
          "CONFLICT (modify/delete)",
          "CONFLICT (modify/delete): a.txt deleted in main and modified in left.  Version left of a.txt left in tree.\n",
        ),
      ],
    );

    expect(parseMergeTreeOutput(stdout, false)).toMatchObject({
      conflicts: [{ kind: "modify/delete", paths: ["a.txt"] }],
    });
  });

  test("reads a rename/delete conflict with the new and the old path", () => {
    const stdout = output(
      [entry("100644", 1, "b.txt"), entry("100644", 2, "b.txt")],
      [
        message(
          ["b.txt", "a.txt"],
          "CONFLICT (rename/delete)",
          "CONFLICT (rename/delete): a.txt renamed to b.txt in left, but deleted in main.\n",
        ),
      ],
    );

    expect(parseMergeTreeOutput(stdout, false)).toMatchObject({
      conflicts: [{ kind: "rename/delete", paths: ["b.txt", "a.txt"] }],
    });
  });

  test("reads a rename/rename conflict with the three paths", () => {
    const stdout = output(
      [
        entry("100644", 1, "a.txt"),
        entry("100644", 2, "b.txt"),
        entry("100644", 3, "c.txt"),
      ],
      [
        message(
          ["a.txt", "b.txt", "c.txt"],
          "CONFLICT (rename/rename)",
          "CONFLICT (rename/rename): a.txt renamed to b.txt in left and to c.txt in main.\n",
        ),
      ],
    );

    expect(parseMergeTreeOutput(stdout, false)).toMatchObject({
      conflicts: [
        { kind: "rename/rename", paths: ["a.txt", "b.txt", "c.txt"] },
      ],
    });
  });

  test("reads every conflict of the merge, in the order of git", () => {
    const stdout = output(
      [
        entry("100644", 1, "a"),
        entry("100644", 2, "a"),
        entry("100644", 3, "a"),
        entry("100644", 1, "b"),
        entry("100644", 2, "b"),
      ],
      [
        message(["a"], "Auto-merging", "Auto-merging a\n"),
        message(["a"], "CONFLICT (contents)"),
        message(["b"], "CONFLICT (modify/delete)"),
      ],
    );

    expect(parseMergeTreeOutput(stdout, false)).toMatchObject({
      conflicts: [
        { kind: "content", paths: ["a"] },
        { kind: "modify/delete", paths: ["b"] },
      ],
    });
  });

  test("keeps a path that has a newline as it is", () => {
    const path = "we ird\nname.txt";
    const stdout = output(
      [entry("100644", 2, path), entry("100644", 3, path)],
      [message([path], "CONFLICT (contents)")],
    );

    expect(parseMergeTreeOutput(stdout, false)).toMatchObject({
      conflicts: [{ kind: "content", paths: [path] }],
    });
  });

  test("accepts an executable file", () => {
    const stdout = output(
      [entry("100755", 2, "run.sh"), entry("100755", 3, "run.sh")],
      [message(["run.sh"], "CONFLICT (contents)")],
    );

    expect(parseMergeTreeOutput(stdout, false).kind).toBe("conflicts");
  });

  test.each([
    ["a binary file", "CONFLICT (binary)"],
    ["a file and a directory", "CONFLICT (file/directory)"],
    ["a different type on each side", "CONFLICT (distinct modes)"],
    [
      "a file that a directory rename may move",
      "CONFLICT (directory rename suggested)",
    ],
    [
      "a submodule that is not checked out",
      "CONFLICT (submodule not initialized)",
    ],
    ["a type that git added later", "CONFLICT (something new)"],
  ])("does not support %s", (_case, type) => {
    const stdout = output(
      [entry("100644", 2, "p")],
      [message(["p"], "CONFLICT (contents)"), message(["p"], type)],
    );

    expect(parseMergeTreeOutput(stdout, false)).toEqual({
      kind: "unsupported",
      reasons: [type],
    });
  });

  test("does not support a message that has a type it does not know", () => {
    const stdout = output(
      [entry("100644", 2, "p")],
      [message(["p"], "CONFLICT (contents)"), message(["p"], "Path updated")],
    );

    expect(parseMergeTreeOutput(stdout, false)).toEqual({
      kind: "unsupported",
      reasons: ["Path updated"],
    });
  });

  test("does not support a submodule", () => {
    const stdout = output(
      [
        entry("160000", 1, "m"),
        entry("160000", 2, "m"),
        entry("160000", 3, "m"),
      ],
      [message(["m"], "CONFLICT (contents)")],
    );

    expect(parseMergeTreeOutput(stdout, false)).toEqual({
      kind: "unsupported",
      reasons: ["file mode 160000"],
    });
  });

  test("does not support a symbolic link", () => {
    const stdout = output(
      [entry("120000", 2, "s"), entry("120000", 3, "s")],
      [message(["s"], "CONFLICT (contents)")],
    );

    expect(parseMergeTreeOutput(stdout, false)).toEqual({
      kind: "unsupported",
      reasons: ["file mode 120000"],
    });
  });

  test("does not support a file that has different modes on the sides", () => {
    const stdout = output(
      [
        entry("100644", 1, "s.sh"),
        entry("100755", 2, "s.sh"),
        entry("100644", 3, "s.sh"),
      ],
      [message(["s.sh"], "CONFLICT (contents)")],
    );

    expect(parseMergeTreeOutput(stdout, false)).toEqual({
      kind: "unsupported",
      reasons: ["different file modes in one path"],
    });
  });

  test("lists each reason once, in the order of the messages", () => {
    const stdout = output(
      [entry("100644", 2, "p")],
      [
        message(["p"], "CONFLICT (binary)"),
        message(["q"], "CONFLICT (file/directory)"),
        message(["r"], "CONFLICT (binary)"),
      ],
    );

    expect(parseMergeTreeOutput(stdout, false)).toEqual({
      kind: "unsupported",
      reasons: ["CONFLICT (binary)", "CONFLICT (file/directory)"],
    });
  });

  test("does not support a conflicted path that no message names", () => {
    const stdout = output(
      [entry("100644", 2, "a"), entry("100644", 2, "other")],
      [message(["a"], "CONFLICT (contents)")],
    );

    expect(parseMergeTreeOutput(stdout, false)).toEqual({
      kind: "unsupported",
      reasons: ["a conflicted path without a message"],
    });
  });

  test("does not support a conflict that reports nothing", () => {
    expect(parseMergeTreeOutput(`${TREE}\0`, false)).toEqual({
      kind: "unsupported",
      reasons: ["unreadable output of git merge-tree"],
    });
  });

  test("does not support a clean merge that has more output", () => {
    expect(parseMergeTreeOutput(`${TREE}\0\0`, true)).toEqual({
      kind: "unsupported",
      reasons: ["unreadable output of git merge-tree"],
    });
  });

  test.each([
    ["an empty output", ""],
    ["a tree that is not an object ID", `not-a-tree${NUL}`],
    ["an output without the final NUL", TREE],
    [
      "a conflicted file entry of another shape",
      `${TREE}${NUL}100644 ${BLOB} 4\ta${NUL}${NUL}${message(["a"], "CONFLICT (contents)")}`,
    ],
    [
      "a list of files that does not end",
      `${TREE}${NUL}100644 ${BLOB} 2\ta${NUL}`,
    ],
    [
      "a path count that is not a number",
      `${TREE}${NUL}100644 ${BLOB} 2\ta${NUL}${NUL}x${NUL}a${NUL}CONFLICT (contents)${NUL}text${NUL}`,
    ],
    [
      "a path count larger than the output",
      `${TREE}${NUL}100644 ${BLOB} 2\ta${NUL}${NUL}3${NUL}a${NUL}CONFLICT (contents)${NUL}text${NUL}`,
    ],
    [
      "a message without its text",
      `${TREE}${NUL}100644 ${BLOB} 2\ta${NUL}${NUL}1${NUL}a${NUL}CONFLICT (contents)${NUL}`,
    ],
    [
      "a message that has no paths",
      `${TREE}${NUL}100644 ${BLOB} 2\ta${NUL}${NUL}0${NUL}CONFLICT (contents)${NUL}text${NUL}`,
    ],
  ])("does not support %s", (_case, stdout) => {
    expect(parseMergeTreeOutput(stdout, false)).toEqual({
      kind: "unsupported",
      reasons: ["unreadable output of git merge-tree"],
    });
  });

  test("reads the tree of the SHA-256 object format", () => {
    const tree = "a".repeat(64);

    expect(parseMergeTreeOutput(`${tree}\0`, true)).toEqual({
      kind: "clean",
      tree,
    });
  });

  test("cuts a long unknown type, and keeps no control character", () => {
    const type = `CONFLICT (${"x".repeat(200)}\u001b[31m)`;
    const stdout = output(
      [entry("100644", 2, "p")],
      [message(["p"], "CONFLICT (contents)"), message(["p"], type)],
    );

    const result = parseMergeTreeOutput(stdout, false);

    expect(result.kind === "unsupported" ? result.reasons[0] : "").toMatch(
      /^CONFLICT \(x{70}$/,
    );
  });
});
