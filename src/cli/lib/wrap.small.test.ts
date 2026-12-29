import { describe, expect, test } from "bun:test";

import { displayWidth } from "@/cli/lib/text";
import {
  longestWord,
  wrapKeepingWords,
  wrapRanges,
  wrapText,
} from "@/cli/lib/wrap";

describe("wrapText", () => {
  test("keeps a text that fits as one line", () => {
    expect(wrapText("abc def", 20)).toEqual(["abc def"]);
  });

  test("breaks a long Japanese text into lines that fit the width", () => {
    expect(wrapText("機能を足して整える", 6)).toEqual([
      "機能を",
      "足して",
      "整える",
    ]);
  });

  test("does not break inside a grapheme", () => {
    expect(wrapText("ab👨\u{200d}👩\u{200d}👧cd", 2)).toEqual([
      "ab",
      "👨\u{200d}👩\u{200d}👧",
      "cd",
    ]);
  });

  test("puts a character wider than the width on a line of its own", () => {
    expect(wrapText("機能", 1)).toEqual(["機", "能"]);
  });

  test("does not break when there is no width to fit", () => {
    expect(wrapText("abc", 0)).toEqual(["abc"]);
  });

  test("keeps an empty text as one empty line", () => {
    expect(wrapText("", 4)).toEqual([""]);
  });

  test("keeps a text of spaces as one line", () => {
    expect(wrapText("      ", 4)).toEqual(["      "]);
  });
});

describe("wrapText that keeps English words whole", () => {
  test("breaks at the space before a word that does not fit", () => {
    expect(wrapText("one two three", 8)).toEqual(["one two", "three"]);
  });

  test("drops the space at the break", () => {
    expect(wrapText("aaaa  bbbb", 5)).toEqual(["aaaa", "bbbb"]);
  });

  test("does not break a path", () => {
    expect(wrapText("see src/cli/lib/wrap.ts now", 20)).toEqual([
      "see",
      "src/cli/lib/wrap.ts",
      "now",
    ]);
  });

  test("does not break a URL in a Japanese sentence", () => {
    expect(wrapText("詳しくは https://example.com/a/b を読む", 24)).toEqual([
      "詳しくは",
      "https://example.com/a/b",
      "を読む",
    ]);
  });

  test("does not break a commit hash", () => {
    expect(wrapText("コミット 0e2226a7 を見る", 12)).toEqual([
      "コミット",
      "0e2226a7 を",
      "見る",
    ]);
  });

  test("breaks between a word and a full-width character", () => {
    expect(wrapText("PR #401 を作る", 8)).toEqual(["PR #401", "を作る"]);
  });

  test("breaks a word that is longer than the width", () => {
    expect(wrapText("abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
  });

  test("breaks a word that is longer than the width, after another word", () => {
    expect(wrapText("ab cdefghij", 4)).toEqual(["ab", "cdef", "ghij"]);
  });

  test("lets the next word follow the rest of a broken word", () => {
    expect(wrapText("abcdefghij kl", 4)).toEqual(["abcd", "efgh", "ij", "kl"]);
  });

  test("keeps the indentation of the first line", () => {
    expect(wrapText("  abc def ghi", 9)).toEqual(["  abc def", "ghi"]);
  });

  test("breaks a word that is longer than the width, even after an indentation", () => {
    expect(wrapText("  abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
  });

  test("counts a character of ambiguous width as two columns when asked to", () => {
    expect(wrapText("αβγδ", 4, { ambiguousWide: true })).toEqual(["αβ", "γδ"]);
  });

  test("counts a character of ambiguous width as one column by default", () => {
    expect(wrapText("αβγδ", 4)).toEqual(["αβγδ"]);
  });

  test("counts a box-drawing line as two columns each", () => {
    expect(wrapText("─".repeat(6), 6, { ambiguousWide: true })).toEqual([
      "───",
      "───",
    ]);
  });
});

describe("wrapText that keeps punctuation off the edge of a line", () => {
  const avoid = { avoidEdgePunctuation: true } as const;

  test("sends the character before a full stop to the next line", () => {
    expect(wrapText("あいう。えお", 6, avoid)).toEqual([
      "あい",
      "う。え",
      "お",
    ]);
  });

  test("sends the character before a closing bracket to the next line", () => {
    expect(wrapText("あいう）えお", 6, avoid)).toEqual([
      "あい",
      "う）え",
      "お",
    ]);
  });

  test("sends a closing run, with the character before it", () => {
    expect(wrapText("あいう。」えお", 6, avoid)).toEqual([
      "あい",
      "う。」",
      "えお",
    ]);
  });

  test("breaks as usual without the option", () => {
    expect(wrapText("あいう。えお", 6)).toEqual(["あいう", "。えお"]);
  });

  test("breaks before a character that may start a line", () => {
    expect(wrapText("あいうえお", 6, avoid)).toEqual(["あいう", "えお"]);
  });

  test("sends an opening bracket at the end of a line to the next line", () => {
    expect(wrapText("あいう「えお", 8, avoid)).toEqual(["あいう", "「えお"]);
  });

  test("falls back to a plain break when the pushed characters would not fit", () => {
    expect(wrapText("あい。", 2, avoid)).toEqual(["あ", "い", "。"]);
  });

  test.each([
    [".", "あいう.えお"],
    [",", "あいう,えお"],
    [")", "あいう)えお"],
    ["]", "あいう]えお"],
    ["?", "あいう?えお"],
    ["!", "あいう!えお"],
    [":", "あいう:えお"],
    [";", "あいう;えお"],
    ["a full-width colon", "あいう：えお"],
    ["a full-width semicolon", "あいう；えお"],
    ["an ellipsis", "あいう…えお"],
  ])("sends the character before %s to the next line", (_case, text) => {
    expect(wrapText(text, 6, avoid)[1]).toMatch(/^う./u);
  });

  test("does not take a dot inside a word for a mark", () => {
    expect(wrapText("あい ab.cd", 6, avoid)).toEqual(["あい", "ab.cd"]);
  });

  test("keeps a long run of closing marks from making lines of one character", () => {
    const lines = wrapText(`あ${"。".repeat(30)}`, 10, avoid);

    expect(
      lines.slice(0, -1).every((line) => Array.from(line).length > 1),
    ).toBe(true);
  });

  test("breaks a run of closing marks as plain text when it reaches the start of the line", () => {
    expect(wrapText(`あ${"。".repeat(7)}`, 6, avoid)).toEqual([
      "あ。。",
      "。。。",
      "。。",
    ]);
  });

  test("does not push the only character of a line", () => {
    expect(wrapText("あ。", 2, avoid)).toEqual(["あ", "。"]);
  });
});

describe("wrapRanges", () => {
  test("returns the ranges of the source text", () => {
    expect(wrapRanges("one two three", 8)).toEqual([
      [0, 7],
      [8, 13],
    ]);
  });
});

describe("longestWord", () => {
  test("is the width of the widest English word", () => {
    expect(longestWord("a src/cli/lib/wrap.ts bb")).toBe(19);
  });

  test("is the width of one full-width character in Japanese text", () => {
    expect(longestWord("機能を足す")).toBe(2);
  });

  test("is 0 for an empty text", () => {
    expect(longestWord("")).toBe(0);
  });
});

describe("wrapKeepingWords", () => {
  test("wraps at the width", () => {
    expect(wrapKeepingWords("aaaa bbbb cccc", 9)).toEqual([
      "aaaa bbbb",
      "cccc",
    ]);
  });

  test("does not break a word that is wider than the width", () => {
    expect(wrapKeepingWords("a acme/afk-factory b", 6)).toEqual([
      "a",
      "acme/afk-factory",
      "b",
    ]);
  });

  test("breaks a list joined with dots at the dots", () => {
    expect(
      wrapKeepingWords("PR · 12月18日 8:04 · 5分 · $1.48 · PR #352", 24),
    ).toEqual(["PR · 12月18日 8:04 · 5分", "$1.48 · PR #352"]);
  });

  test("does not break inside an entry of a list", () => {
    expect(
      wrapKeepingWords(
        "変更1ファイル（+8 −0） · 注意が必要な変更: 保護パス",
        30,
      ),
    ).toEqual(["変更1ファイル（+8 −0）", "注意が必要な変更: 保護パス"]);
  });

  test("breaks an entry that is wider than the line between its words", () => {
    expect(wrapKeepingWords("a · bbbb cccc dddd · e", 9)).toEqual([
      "a",
      "bbbb cccc",
      "dddd · e",
    ]);
  });
});

// 決まった種から、同じ並びの乱数を作る。性質のテストを、毎回同じ入力で流すため。
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

const PIECES = [
  "abc",
  "https://example.com/a/b/c",
  "src/cli/lib/wrap.ts",
  "0e2226a7",
  "機能",
  "を",
  "足す",
  "。",
  "、",
  "（",
  "）",
  "「",
  "」",
  " ",
  " ",
  "  ",
  "#401",
  "αβ",
  "👨\u{200d}👩",
] as const;

function sample(next: () => number): string {
  return Array.from(
    { length: 5 + Math.floor(next() * 40) },
    () => PIECES[Math.floor(next() * PIECES.length)],
  ).join("");
}

function withoutSpaces(text: string): string {
  return text.replaceAll(/\s/gu, "");
}

describe("wrapText as a property", () => {
  const next = random(20_261_220);
  const samples = Array.from({ length: 60 }, () => sample(next));
  const widths = [8, 20, 33, 60, 100, 120];

  test.each(widths)(
    "keeps every character and adds none (width %d)",
    (width) => {
      for (const text of samples) {
        const lines = wrapText(text, width, {
          ambiguousWide: true,
          avoidEdgePunctuation: true,
        });
        expect(withoutSpaces(lines.join(""))).toBe(withoutSpaces(text));
      }
    },
  );

  test.each(widths)("keeps each line within the width (width %d)", (width) => {
    for (const text of samples) {
      const lines = wrapText(text, width, {
        ambiguousWide: true,
        avoidEdgePunctuation: true,
      });
      const widest = Math.max(
        ...lines.map((line) => displayWidth(line, { ambiguousWide: true })),
      );
      expect(widest).toBeLessThanOrEqual(Math.max(width, 4));
    }
  });
});
