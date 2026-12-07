import { describe, expect, test } from "bun:test";

import { describeModelines, findModelines } from "@/cli/modeline";

const BODY = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl";

// 本文の指定の行(1 から数える)を、別の文に替える。
function withLine(line: number, text: string): string {
  return BODY.split("\n")
    .map((each, index) => (index + 1 === line ? text : each))
    .join("\n");
}

describe("findModelines for vim", () => {
  test.each([
    ["vim: at the start of the first line", "vim: set ft=sh:"],
    ["vi: with options", "vi: ts=4"],
    ["ex: with options", "ex: noet"],
    ["Vim: in capitals", "Vim: set sw=2"],
    ["a comment before it", "<!-- vim: set ts=4 -->"],
    ["a space before it", "text vim: ts=4"],
    ["a tab before it", "text\tvim: ts=4"],
    ["a version", "vim700: ts=4"],
    ["a version with a comparison", "vim>700: ts=4"],
    ["the set form", "// vim: set noai:"],
  ])("finds %s", (_case, text) => {
    expect(findModelines(withLine(1, text))).toEqual([
      { line: 1, kind: "vim" },
    ]);
  });

  test.each([
    ["the fifth line", 5, true],
    ["the sixth line", 6, false],
    ["the sixth from the end", 7, false],
    ["the fifth from the end", 8, true],
    ["the last line", 12, true],
  ])(
    "looks at the first and last five lines only (%s)",
    (_case, line, found) => {
      expect(findModelines(withLine(line, "vim: ts=4")).length > 0).toBe(found);
    },
  );

  test.each([
    ["a word that ends in ex", "the regex: a b"],
    ["a word that ends in vi", "the lvi: x"],
    ["no colon", "vim is nice"],
    ["a name that starts with vim", "vimrc: x"],
  ])("does not take %s for a modeline", (_case, text) => {
    expect(findModelines(withLine(1, text))).toEqual([]);
  });

  test("finds a modeline in a text of fewer lines than the window", () => {
    expect(findModelines("vim: ts=4")).toEqual([{ line: 1, kind: "vim" }]);
  });

  test("names each line only once when the window overlaps", () => {
    expect(findModelines("a\nvim: ts=4\nb")).toEqual([
      { line: 2, kind: "vim" },
    ]);
  });

  test("names a line once when two kinds apply to it", () => {
    expect(findModelines("-*- mode: sh -*- vim: ts=4:")).toEqual([
      { line: 1, kind: "vim" },
    ]);
  });

  test("finds every line that has one", () => {
    expect(findModelines(withLine(12, "vim: a:") + "\nvi: b:")).toEqual([
      { line: 12, kind: "vim" },
      { line: 13, kind: "vim" },
    ]);
  });
});

describe("findModelines for Emacs", () => {
  test.each([
    ["the first line", 1],
    ["the second line", 2],
  ])("finds the file variables in the mode line on %s", (_case, line) => {
    expect(
      findModelines(withLine(line, "# -*- mode: sh; eval: (x) -*-")),
    ).toEqual([{ line, kind: "emacs-mode" }]);
  });

  test("does not take the mode line on the third line", () => {
    expect(findModelines(withLine(3, "-*- mode: sh -*-"))).toEqual([]);
  });

  test("finds the block of local variables near the end", () => {
    const text = `${BODY}\n\nLocal Variables:\neval: (x)\nEnd:`;

    expect(findModelines(text)).toEqual([
      { line: 14, kind: "emacs-variables" },
    ]);
  });

  test("finds the block of local variables that follows a comment mark", () => {
    const text = `${BODY}\n<!-- Local Variables: -->`;

    expect(findModelines(text)).toEqual([
      { line: 13, kind: "emacs-variables" },
    ]);
  });

  test("does not look for local variables far from the end", () => {
    const text = `Local Variables:\n${"x".repeat(4000)}`;

    expect(findModelines(text)).toEqual([]);
  });
});

describe("findModelines", () => {
  test("finds nothing in plain text", () => {
    expect(findModelines("説明です\n\n- 項目\n- 項目")).toEqual([]);
  });

  test("finds nothing in an empty text", () => {
    expect(findModelines("")).toEqual([]);
  });

  test("reads CRLF line ends as line ends", () => {
    expect(findModelines("a\r\nvim: ts=4\r\nb")).toEqual([
      { line: 2, kind: "vim" },
    ]);
  });
});

describe("describeModelines", () => {
  test("names each line and what it changes", () => {
    expect(
      describeModelines([
        { line: 1, kind: "vim" },
        { line: 2, kind: "emacs-mode" },
        { line: 14, kind: "emacs-variables" },
      ]),
    ).toBe(
      "1 行目（vim の modeline）、2 行目（Emacs のファイル変数）、14 行目（Emacs のローカル変数）",
    );
  });
});
