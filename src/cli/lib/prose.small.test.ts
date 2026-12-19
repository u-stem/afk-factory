import { describe, expect, test } from "bun:test";

import { flowLines, proseLines } from "@/cli/lib/prose";
import { displayWidth } from "@/cli/lib/text";

const plain = (room: number) => ({
  room,
  startColumn: 0,
  bold: undefined,
});

const marked = (room: number) => ({
  room,
  startColumn: 0,
  bold: (text: string) => `<${text}>`,
});

describe("proseLines", () => {
  test("keeps a short line as it is", () => {
    expect(proseLines("short line", plain(40))).toEqual(["short line"]);
  });

  test("keeps an empty line", () => {
    expect(proseLines("a\n\nb", plain(40))).toEqual(["a", "", "b"]);
  });

  test("removes the spaces at the end of a line", () => {
    expect(proseLines("a   ", plain(40))).toEqual(["a"]);
  });

  test("expands a tab from the start column", () => {
    expect(proseLines("a\tb", { ...plain(40), startColumn: 4 })).toEqual([
      "a   b",
    ]);
  });

  test("does not wrap a line when there is no room to wrap", () => {
    expect(proseLines("あいうえお", plain(0))).toEqual(["あいうえお"]);
  });
});

describe("proseLines that aligns a wrapped line", () => {
  test("aligns a bullet to the start of its text", () => {
    expect(proseLines("- aaaa bbbb cccc dddd eeee ffff", plain(20))).toEqual([
      "- aaaa bbbb cccc",
      "  dddd eeee ffff",
    ]);
  });

  test("aligns a nested bullet under its own text", () => {
    expect(proseLines("  - aaaa bbbb cccc dddd eeee", plain(20))).toEqual([
      "  - aaaa bbbb cccc",
      "    dddd eeee",
    ]);
  });

  test("aligns a numbered item after its number", () => {
    expect(proseLines("12. aaaa bbbb cccc dddd eeee", plain(20))).toEqual([
      "12. aaaa bbbb cccc",
      "    dddd eeee",
    ]);
  });

  test("puts the quote mark on every line of a quote", () => {
    expect(proseLines("> aaaa bbbb cccc dddd eeee ffff", plain(20))).toEqual([
      "> aaaa bbbb cccc",
      "> dddd eeee ffff",
    ]);
  });

  test("puts both marks on every line of a nested quote", () => {
    expect(proseLines("> > aaaa bbbb cccc dddd eeee", plain(20))).toEqual([
      "> > aaaa bbbb cccc",
      "> > dddd eeee",
    ]);
  });

  test("aligns a bullet inside a quote", () => {
    expect(proseLines("> - aaaa bbbb cccc dddd eeee", plain(20))).toEqual([
      "> - aaaa bbbb cccc",
      ">   dddd eeee",
    ]);
  });

  test("wraps Japanese text under a bullet", () => {
    expect(proseLines("- あいうえおかきくけこさしすせそ", plain(16))).toEqual([
      "- あいうえおかき",
      "  くけこさしすせ",
      "  そ",
    ]);
  });

  test("shows a mark without text as the mark alone", () => {
    expect(proseLines("> \n-  ", plain(20))).toEqual([">", "-"]);
  });

  test("does not align under a mark when the room is too narrow", () => {
    expect(proseLines("- aaaa bbbb", plain(10))).toEqual(["- aaaa", "bbbb"]);
  });
});

describe("proseLines that reads Markdown", () => {
  test("drops the marks of a heading and makes it bold", () => {
    expect(proseLines("## 目的", marked(40))).toEqual(["<目的>"]);
  });

  test("wraps a heading without a mark", () => {
    expect(proseLines("# aaaa bbbb cccc", marked(10))).toEqual([
      "<aaaa bbbb>",
      "<cccc>",
    ]);
  });

  test("leaves a heading as written when it cannot be bold", () => {
    expect(proseLines("## 目的", plain(40))).toEqual(["## 目的"]);
  });

  test("does not take a hash without a space for a heading", () => {
    expect(proseLines("#401 を直す", marked(40))).toEqual(["#401 を直す"]);
  });

  test("makes bold text bold and drops its marks", () => {
    expect(proseLines("a **bold** b", marked(40))).toEqual(["a <bold> b"]);
  });

  test("makes two bold parts bold", () => {
    expect(proseLines("**a** and **b**", marked(40))).toEqual(["<a> and <b>"]);
  });

  test("makes bold text bold on each line it is wrapped to", () => {
    expect(proseLines("x **aaaa bbbb cccc** y", marked(11))).toEqual([
      "x <aaaa bbbb>",
      "<cccc> y",
    ]);
  });

  test("leaves bold marks that do not end as written", () => {
    expect(proseLines("a **b c", marked(40))).toEqual(["a **b c"]);
  });

  test("leaves empty bold marks as written", () => {
    expect(proseLines("a **** b", marked(40))).toEqual(["a **** b"]);
  });

  test("leaves bold marks next to spaces as written", () => {
    expect(proseLines("a ** b ** c", marked(40))).toEqual(["a ** b ** c"]);
  });

  test("leaves the marks inside inline code as written", () => {
    expect(proseLines("`**a**` and **b**", marked(40))).toEqual([
      "`**a**` and <b>",
    ]);
  });

  test("treats a backtick that does not close as a plain character", () => {
    expect(proseLines("a ` **b**", marked(40))).toEqual(["a ` <b>"]);
  });

  test.each([
    ["a link", "[text](https://example.com)"],
    ["an image", "![alt](a.png)"],
    ["a table row", "| a | b |"],
    ["a plain star", "a * b"],
  ])("leaves %s as written", (_case, text) => {
    expect(proseLines(text, marked(60))).toEqual([text]);
  });
});

describe("proseLines for a code fence", () => {
  test("keeps the text inside a fence as written", () => {
    expect(proseLines("```\n## a **b**\n```", marked(40))).toEqual([
      "```",
      "## a **b**",
      "```",
    ]);
  });

  test("keeps the indentation of a code line that is wrapped", () => {
    expect(proseLines("```\n    abcdefghij\n```", plain(8))).toEqual([
      "```",
      "    abcd",
      "    efgh",
      "    ij",
      "```",
    ]);
  });

  test("breaks a code line at the width, even inside a word", () => {
    expect(proseLines("```\nabcdefghij klm\n```", plain(6))).toEqual([
      "```",
      "abcdef",
      "ghij k",
      "lm",
      "```",
    ]);
  });

  test("does not keep an indentation that takes most of the room", () => {
    expect(proseLines("```\n      abcdefgh\n```", plain(8))).toEqual([
      "```",
      "      ab",
      "cdefgh",
      "```",
    ]);
  });

  test("treats the rest as code when the fence does not close", () => {
    expect(proseLines("```\n**a**\n- b", marked(40))).toEqual([
      "```",
      "**a**",
      "- b",
    ]);
  });

  test("starts a fence inside a quote", () => {
    expect(proseLines("> ```\n> **a**\n> ```\n**b**", marked(40))).toEqual([
      "> ```",
      "> **a**",
      "> ```",
      "<b>",
    ]);
  });

  test("keeps a blank line inside a fence", () => {
    expect(proseLines("~~~\n\n~~~", plain(40))).toEqual(["~~~", "", "~~~"]);
  });

  test("does not wrap a code line when there is no room to wrap", () => {
    expect(proseLines("```\nabcdef\n```", plain(0))).toEqual([
      "```",
      "abcdef",
      "```",
    ]);
  });
});

describe("flowLines", () => {
  test("puts the first mark before the text", () => {
    expect(flowLines("aaaa bbbb", { first: "  ", width: 40 })).toEqual([
      "  aaaa bbbb",
    ]);
  });

  test("wraps under the text", () => {
    expect(flowLines("aaaa bbbb cccc", { first: "  1. ", width: 14 })).toEqual([
      "  1. aaaa bbbb",
      "     cccc",
    ]);
  });

  test("uses the given mark for the lines after the first", () => {
    expect(
      flowLines("aaaa bbbb cccc", { first: "- ", rest: "  ", width: 10 }),
    ).toEqual(["- aaaa", "  bbbb", "  cccc"]);
  });

  test("does not wrap when the width is not given", () => {
    expect(
      flowLines("aaaa bbbb cccc", { first: "  ", width: undefined }),
    ).toEqual(["  aaaa bbbb cccc"]);
  });

  test("keeps a line within 100 columns on a wider terminal", () => {
    const lines = flowLines("word ".repeat(60).trim(), {
      first: "  ",
      width: 300,
    });

    expect(
      Math.max(...lines.map((line) => displayWidth(line))),
    ).toBeLessThanOrEqual(100);
  });

  test("paints each piece, and leaves an empty piece alone", () => {
    expect(
      flowLines("aaaa bbbb", {
        first: "  ",
        width: 8,
        paint: (text) => `<${text}>`,
      }),
    ).toEqual(["  <aaaa>", "  <bbbb>"]);
  });

  test("does not cut a long word", () => {
    expect(
      flowLines("see https://example.com/a/b/c", { first: "  ", width: 12 }),
    ).toEqual(["  see", "  https://example.com/a/b/c"]);
  });

  test("keeps an empty text as one line with no paint on it", () => {
    expect(
      flowLines("", { first: "  ", width: 12, paint: (text) => `<${text}>` }),
    ).toEqual(["  "]);
  });
});

// 決まった種から、同じ並びの乱数を作る。
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

const PIECES = [
  "```",
  "~~~",
  "**",
  "`",
  "# ",
  "## ",
  "- ",
  "1. ",
  "> ",
  "  ",
  "\t",
  "\n",
  "\n",
  "abc",
  "https://example.com/a/b/c",
  "機能",
  "を",
  "。",
  "（",
  "）",
  "αβ",
  "│",
  "\u001b[2J",
  "\u2028",
] as const;

function sample(next: () => number): string {
  return Array.from(
    { length: 10 + Math.floor(next() * 60) },
    () => PIECES[Math.floor(next() * PIECES.length)],
  ).join("");
}

describe("proseLines for any text", () => {
  const next = random(20_261_221);
  const samples = Array.from({ length: 80 }, () => sample(next));
  const rooms = [16, 30, 60, 95];

  test.each(rooms)("keeps each line within the room (room %d)", (room) => {
    const painted = {
      room,
      startColumn: 0,
      bold: (text: string) => `\u001b[1m${text}\u001b[22m`,
    };
    for (const text of samples) {
      for (const line of proseLines(text, painted)) {
        expect(displayWidth(line, { ambiguousWide: true })).toBeLessThanOrEqual(
          room,
        );
      }
    }
  });

  test.each(rooms)(
    "adds no escape that the text did not have (room %d)",
    (room) => {
      for (const text of samples) {
        const lines = proseLines(text.replaceAll("\u001b", ""), plain(room));
        expect(lines.some((line) => line.includes("\u001b"))).toBe(false);
      }
    },
  );
});
