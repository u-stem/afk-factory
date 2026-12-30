import { describe, expect, test } from "bun:test";

import { describeModelines, findModelines } from "@/cli/modeline";
import { descriptionTemplate } from "@/shared/description-template";
import { WORK_ITEM_KINDS } from "@/shared/work-item-labels";

const BODY = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl";

// 本文の指定の行(1 から数える)を、別の文に替える。
function withLine(line: number, text: string): string {
  return BODY.split("\n")
    .map((each, index) => (index + 1 === line ? text : each))
    .join("\n");
}

describe("findModelines for vim", () => {
  // vim 9.1(headless の `vim -es -u DEFAULTS` で `ts=7` が効くかを確かめた)が、modeline として読む書き方。
  test.each([
    ["vim: at the start of the first line", "vim: set ft=sh:"],
    ["vim: without the set form", "vim: ts=4"],
    ["vi: with options", "vi: ts=4"],
    ["ex: after a space", " ex: noet"],
    ["ex: after text", "text ex: noet"],
    ["Vim: in capitals, in the set form", "Vim: set sw=2:"],
    ["Vim: in capitals, with no space before set", "Vim:set sw=2:"],
    ["a comment before it", "<!-- vim: set ts=4: -->"],
    ["a slash comment before it", "// vim: set noai:"],
    ["a tab before it", "text\tvim: ts=4"],
    ["a carriage return before it", "text\rvim: ts=4"],
    ["a form feed before it", "text\fvim: ts=4"],
    ["a vertical tab before it", "text\vvim: ts=4"],
    ["a version", "vim700: ts=4"],
    ["the version of vim 9.1", "vim901: ts=4"],
    ["a version in capitals", "Vim700: set ts=4:"],
    ["a comparison with a version", "vim>700: ts=4"],
    ["a comparison with no version", "vim>: ts=4"],
    ["the version of vim 9.1 with =", "vim=901: ts=4"],
    ["a comparison with no version, in capitals", "Vim>: set ts=4:"],
  ])("finds %s", (_case, text) => {
    expect(findModelines(withLine(1, text))).toEqual([
      { line: 1, kind: "vim" },
    ]);
  });

  // vim 9.1 は読まないが、版が違う vim は読む(版の比べ方で決まる)書き方。見逃さないよう、見つける。
  test.each([
    ["a version newer than vim 9.1", "vim9999: ts=4"],
    ["a version older than vim 9.1 with =", "vim=700: ts=4"],
    ["a newer version with <", "vim<9999: ts=4"],
    ["an older version with <", "vim<700: ts=4"],
    ["a newer version with >", "vim>9999: ts=4"],
  ])("finds %s, which only some versions of vim read", (_case, text) => {
    expect(findModelines(withLine(1, text))).toEqual([
      { line: 1, kind: "vim" },
    ]);
  });

  test("finds a modeline after a byte order mark at the start", () => {
    expect(findModelines("\ufeffvim: ts=4\nb")).toEqual([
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
    ["LF", "\n"],
    ["CRLF", "\r\n"],
  ])(
    "counts the last five lines without the empty one after a final %s",
    (_case, lineEnd) => {
      const text = [
        "1",
        "2",
        "3",
        "4",
        "5",
        "vim: set ts=7:",
        "7",
        "8",
        "9",
        "10",
      ]
        .map((line) => line + lineEnd)
        .join("");

      expect(findModelines(text)).toEqual([{ line: 6, kind: "vim" }]);
    },
  );

  test("does not count a line before the last five when the text ends with a line break", () => {
    const text = [
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "vim: ts=7",
      "8",
      "9",
      "10",
      "11",
      "12",
    ]
      .map((line) => line + "\n")
      .join("");

    expect(findModelines(text)).toEqual([]);
  });

  // 読まれない書き方と、ふつうの文。誤って止めると、`edit --edit` は無視する指定もなく断るので、見つけない。
  test.each([
    ["a word that ends in ex", "the regex: a b"],
    ["a word that ends in vi", "the lvi: x"],
    ["no colon", "vim is nice"],
    ["a name that starts with vim", "vimrc: x"],
    ["ex: at the start of the line", "ex: noet"],
    ["Ex: in prose", "Ex: add a button"],
    ["Ex: after a space", " Ex: add a button"],
    ["Vi: in capitals", " Vi: ts=4"],
    ["VIM: in capitals", " VIM: ts=4"],
    ["Vim: in capitals, not in the set form", "Vim: ts=4"],
    ["Vim: with a word that only starts with set", "Vim: setx ts=4:"],
    ["a comparison < with no version", "vim<: ts=4"],
    ["a comparison = with no version", "vim=: ts=4"],
    ["a space before the colon", "vim : ts=4"],
    ["a URL with a port", "https://x.com/vi:80"],
    ["a non-breaking space before it", "text vim: ts=4"],
    ["a mark before it", "#vim: ts=4"],
    ["ex: after a byte order mark at the start", "\ufeffex: ts=4"],
    ["a Markdown table separator", "|---|---|"],
    ["a command that opens vim", "```sh vim notes.md ```"],
    ["a name in a sentence", "Open it in vim and save."],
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

  test.each([
    ["the plain form", "Local Variables:\neval: (x)\nEnd:"],
    ["capitals", "LOCAL VARIABLES:\neval: (x)\nEND:"],
    ["lower case", "local variables:\neval: (x)\nend:"],
    [
      "a comment mark",
      "<!-- Local Variables: -->\n<!-- eval: (x) -->\n<!-- End: -->",
    ],
    ["a hash mark", "# Local Variables:\n# eval: (x)\n# End:"],
    ["a line break of CRLF", "Local Variables:\r\neval: (x)\r\nEnd:\r\n"],
  ])("finds the block of local variables in %s", (_case, block) => {
    expect(findModelines(`${BODY}\n${block}`)).toEqual([
      { line: 13, kind: "emacs-variables" },
    ]);
  });

  test.each([
    ["no End: line", "Local Variables: are described below"],
    ["only an End: line before it", "End:\nLocal Variables:\neval: (x)"],
    ["an End: that ends a longer word", "Local Variables:\nweekend: x"],
  ])("does not take a marker with %s for local variables", (_case, block) => {
    expect(findModelines(`${BODY}\n${block}`)).toEqual([]);
  });

  test("does not look for local variables far from the end", () => {
    const text = `Local Variables:\n${"x".repeat(4000)}\nEnd:`;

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
      "1行目（vim の modeline）、2行目（Emacs のファイル変数）、14行目（Emacs のローカル変数）",
    );
  });
});

describe("findModelines for the description templates", () => {
  // 公式のテンプレートを、そのまま読み込む画面や CLI の入力に使っても、modeline として読まれない。
  test.each(WORK_ITEM_KINDS)("finds none in the template (%s)", (kind) => {
    expect(findModelines(descriptionTemplate(kind))).toEqual([]);
  });
});
