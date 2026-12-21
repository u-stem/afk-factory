import { describe, expect, test } from "bun:test";

import { createStyle } from "@/cli/lib/style";
import { displayWidth } from "@/cli/lib/text";
import {
  type Cell,
  columnWidths,
  formatPairs,
  formatTable,
  markedCell,
  type Row,
} from "@/cli/table";

function row(...texts: string[]): Row {
  return { cells: texts.map((text): Cell => ({ text })) };
}

const OPTIONS = {
  align: ["right", "left", "left"],
  flex: 1,
  indent: "  ",
  width: undefined,
} as const;

describe("formatTable", () => {
  test("aligns the columns by the display width", () => {
    const lines = formatTable(
      [row("9", "機能を足す", "機能"), row("16", "ab", "不具合")],
      OPTIONS,
    );

    expect(lines).toEqual([
      "   9  機能を足す  機能",
      "  16  ab          不具合",
    ]);
  });

  test("pads the left of the last column when it is aligned right", () => {
    const lines = formatTable([row("a", "9"), row("b", "16")], {
      ...OPTIONS,
      align: ["left", "right"],
      flex: 0,
    });

    expect(lines).toEqual(["  a   9", "  b  16"]);
  });

  test("does not leave a space at the end of a line", () => {
    const [line] = formatTable(
      [row("1", "a", "x"), row("2", "bbb", "")],
      OPTIONS,
    );

    expect(line?.endsWith(" ")).toBe(false);
  });

  test("cuts only the flexible column when the width is short", () => {
    const lines = formatTable(
      [row("16", "ログイン画面のエラーを分かりやすく直す", "機能")],
      { ...OPTIONS, width: 30 },
    );

    expect(lines.map((line) => displayWidth(line))).toEqual([30]);
  });

  test("ends the cut text with an ellipsis", () => {
    const lines = formatTable(
      [row("16", "ログイン画面のエラーを分かりやすく直す", "機能")],
      { ...OPTIONS, width: 30 },
    );

    expect(lines[0]).toBe("  16  ログイン画面のエ…   機能");
  });

  test("does not cut anything when the width is not given", () => {
    const title = "ログイン画面のエラーを分かりやすく直す".repeat(5);

    const lines = formatTable([row("16", title, "機能")], OPTIONS);

    expect(lines[0]).toContain(title);
  });

  test("keeps a minimum width for the flexible column", () => {
    const lines = formatTable(
      [row("16", "ログイン画面のエラーを分かりやすく直す", "機能")],
      { ...OPTIONS, width: 5 },
    );

    expect(lines[0]).toBe("  16  ログイ…   機能");
  });

  test("writes the note under the flexible column", () => {
    const lines = formatTable(
      [
        {
          cells: [{ text: "16" }, { text: "title" }, { text: "機能" }],
          note: { text: "検証が通りませんでした" },
        },
      ],
      OPTIONS,
    );

    expect(lines).toEqual([
      "  16  title  機能",
      "      検証が通りませんでした",
    ]);
  });

  test("cuts the note to the width", () => {
    const lines = formatTable(
      [
        {
          cells: [{ text: "16" }, { text: "title" }, { text: "機能" }],
          note: { text: "検証が通りませんでした検証が通りませんでした" },
        },
      ],
      { ...OPTIONS, width: 24 },
    );

    expect(lines[1]).toBe("      検証が通りません…");
  });

  test("paints the text after measuring the width", () => {
    const style = createStyle(true);

    const lines = formatTable(
      [
        {
          cells: [
            { text: "1", paint: style.dim },
            { text: "ab" },
            { text: "x" },
          ],
        },
        row("22", "abcd", "y"),
      ],
      OPTIONS,
    );

    expect(lines[0]).toBe("   \u001b[2m1\u001b[22m  ab    x");
  });

  test("paints the note", () => {
    const style = createStyle(true);

    const lines = formatTable(
      [
        {
          cells: [{ text: "1" }, { text: "ab" }, { text: "x" }],
          note: { text: "n", paint: style.dim },
        },
      ],
      OPTIONS,
    );

    expect(lines[1]).toBe("     \u001b[2mn\u001b[22m");
  });
});

describe("formatPairs", () => {
  test("aligns the values after the widest label", () => {
    const lines = formatPairs([
      [{ text: "番号" }, { text: "#16" }],
      [{ text: "リポジトリ" }, { text: "acme/web" }],
    ]);

    expect(lines).toEqual(["番号        #16", "リポジトリ  acme/web"]);
  });

  test("indents each line", () => {
    const lines = formatPairs([[{ text: "a" }, { text: "b" }]], "  ");

    expect(lines).toEqual(["  a  b"]);
  });

  test("paints the label and the value", () => {
    const style = createStyle(true);

    const lines = formatPairs([
      [
        { text: "a", paint: style.dim },
        { text: "b", paint: style.bold },
      ],
    ]);

    expect(lines).toEqual(["\u001b[2ma\u001b[22m  \u001b[1mb\u001b[22m"]);
  });
});

describe("formatPairs that wraps the value", () => {
  test("aligns the next line of a long value under the value", () => {
    const lines = formatPairs(
      [
        [{ text: "状態" }, { text: "aaaa bbbb cccc dddd" }],
        [{ text: "" }, { text: "memo" }],
      ],
      "  ",
      18,
    );

    expect(lines).toEqual([
      "  状態  aaaa bbbb",
      "        cccc dddd",
      "        memo",
    ]);
  });

  test("does not cut a URL that is wider than the room", () => {
    const lines = formatPairs(
      [[{ text: "画面" }, { text: "http://127.0.0.1:23500/items/abc" }]],
      "  ",
      20,
    );

    expect(lines).toEqual(["  画面  http://127.0.0.1:23500/items/abc"]);
  });

  test("paints each wrapped line of the value", () => {
    const lines = formatPairs(
      [[{ text: "a" }, { text: "bbbb cccc", paint: (text) => `<${text}>` }]],
      "",
      9,
    );

    expect(lines).toEqual(["a  <bbbb>", "   <cccc>"]);
  });

  test("does not wrap when the width is not given", () => {
    const lines = formatPairs([[{ text: "a" }, { text: "bbbb cccc" }]]);

    expect(lines).toEqual(["a  bbbb cccc"]);
  });
});

describe("the cells", () => {
  const FORGED = "x\n  #99  機能  偽の行";

  test("never break a row into several lines", () => {
    const lines = formatTable([row("1", FORGED, "機能")], OPTIONS);

    expect(lines).toEqual(["  1  x #99 機能 偽の行  機能"]);
  });

  test("never break the note of a row", () => {
    const lines = formatTable(
      [{ cells: [{ text: "1" }, { text: "a" }], note: { text: FORGED } }],
      { ...OPTIONS, align: ["right", "left"] },
    );

    expect(lines[1]).toBe("     x #99 機能 偽の行");
  });

  test("never keep a tab, which the width does not count", () => {
    const lines = formatTable([row("1", "a\t\tb", "機能")], OPTIONS);

    expect(lines).toEqual(["  1  a b  機能"]);
  });

  test("never keep a tab in a pair", () => {
    const lines = formatPairs([[{ text: "状態" }, { text: "a\tb" }]], "  ");

    expect(lines).toEqual(["  状態  a b"]);
  });

  test("lose their control characters", () => {
    const lines = formatTable([row("1", "a\u001b[2Jb", "機能")], OPTIONS);

    expect(lines[0]).toBe("  1  a[2Jb  機能");
  });

  test("are counted by their single-line text when the columns are measured", () => {
    expect(columnWidths([row("1", "a\nb")])).toEqual([1, 3]);
  });

  test("never break a pair into several lines", () => {
    const lines = formatPairs([[{ text: "状態" }, { text: FORGED }]], "  ");

    expect(lines).toEqual(["  状態  x #99 機能 偽の行"]);
  });
});

describe("formatTable that wraps instead of cutting", () => {
  const WRAP = { ...OPTIONS, overflow: "wrap" } as const;

  test("wraps the flexible column under itself", () => {
    const lines = formatTable(
      [row("16", "ログイン画面のエラーを分かりやすく直す", "機能")],
      { ...WRAP, width: 30 },
    );

    expect(lines).toEqual([
      "  16  ログイン画面のエラ  機能",
      "      ーを分かりやすく直",
      "      す",
    ]);
  });

  test("does not break a word of the flexible column", () => {
    const lines = formatTable(
      [row("16", "acme/afk-factory-extension", "機能")],
      { ...WRAP, width: 20 },
    );

    expect(lines).toEqual(["  16  acme/afk-factory-extension  機能"]);
  });

  test("keeps the other columns on the first line", () => {
    const lines = formatTable(
      [row("16", "aaaa bbbb cccc dddd eeee ffff", "機能")],
      { ...WRAP, width: 32 },
    );

    expect(lines.map((line) => line.endsWith("機能"))).toEqual([true, false]);
  });

  test("does not wrap when the width is not given", () => {
    const lines = formatTable([row("16", "aaaa bbbb cccc dddd", "機能")], WRAP);

    expect(lines).toEqual(["  16  aaaa bbbb cccc dddd  機能"]);
  });

  test("wraps the note under the flexible column", () => {
    const lines = formatTable(
      [
        {
          cells: [{ text: "16" }, { text: "title" }, { text: "機能" }],
          note: { text: "aaaa bbbb cccc dddd eeee ffff" },
        },
      ],
      { ...WRAP, width: 24 },
    );

    expect(lines.slice(1)).toEqual([
      "      aaaa bbbb cccc",
      "      dddd eeee ffff",
    ]);
  });

  test("does not break a word of the note that is wider than the room", () => {
    const lines = formatTable(
      [
        {
          cells: [{ text: "16" }, { text: "title" }, { text: "機能" }],
          note: { text: "01a23a03-3ee2-7035-a513-b1b5edca1526" },
        },
      ],
      { ...WRAP, width: 20 },
    );

    expect(lines[1]).toBe("      01a23a03-3ee2-7035-a513-b1b5edca1526");
  });

  test("paints each wrapped piece of the flexible column", () => {
    const lines = formatTable(
      [
        {
          cells: [
            { text: "16" },
            { text: "aaaa bbbb cccc", paint: (text) => `<${text}>` },
            { text: "機能" },
          ],
        },
      ],
      { ...WRAP, width: 24, flex: 1 },
    );

    expect(lines).toEqual(["  16  <aaaa bbbb>     機能", "      <cccc>"]);
  });
});

describe("formatTable with lines after a row", () => {
  test("puts the lines after the note, as they are", () => {
    const lines = formatTable(
      [
        {
          cells: [{ text: "1" }, { text: "ab" }],
          note: { text: "memo" },
          after: ["    | a  b", ""],
        },
        row("16", "c"),
      ],
      OPTIONS,
    );

    expect(lines).toEqual([
      "   1  ab",
      "      memo",
      "    | a  b",
      "",
      "  16  c",
    ]);
  });
});

describe("formatTable that folds the columns after one", () => {
  const FOLD = {
    ...OPTIONS,
    align: ["left", "left", "left"],
    flex: 2,
    fold: 2,
    overflow: "wrap",
  } as const;

  test("keeps one line for a row when it fits", () => {
    const lines = formatTable([row("a", "b", "c")], { ...FOLD, width: 80 });

    expect(lines).toEqual(["  a  b  c"]);
  });

  test("moves the columns after the fold to the line below, under the second column", () => {
    const lines = formatTable(
      [row("aaaa", "bbbb", "acme/afk-factory-extension")],
      { ...FOLD, width: 20 },
    );

    expect(lines).toEqual([
      "  aaaa  bbbb",
      "        acme/afk-factory-extension",
    ]);
  });

  test("folds every row in the same way", () => {
    const lines = formatTable(
      [row("aaaa", "bbbb", "acme/afk-factory-extension"), row("a", "b", "c")],
      { ...FOLD, width: 20 },
    );

    expect(lines).toEqual([
      "  aaaa  bbbb",
      "        acme/afk-factory-extension",
      "  a     b",
      "        c",
    ]);
  });

  test("keeps the note under the flexible column when it is above the fold", () => {
    const lines = formatTable(
      [
        {
          cells: [{ text: "aaaa" }, { text: "bbbb" }, { text: "c" }],
          note: { text: "memo" },
        },
      ],
      { ...FOLD, align: ["left", "left", "left"], flex: 0, fold: 2, width: 9 },
    );

    expect(lines).toEqual(["  aaaa  bbbb", "  memo", "        c"]);
  });

  test("puts the lines after a row below the folded line", () => {
    const lines = formatTable(
      [
        {
          cells: [{ text: "aaaa" }, { text: "bbbb" }, { text: "c" }],
          after: ["  | x\ty"],
        },
        row("a", "b", "c"),
      ],
      { ...FOLD, align: ["left", "left", "left"], flex: 0, fold: 2, width: 9 },
    );

    expect(lines).toEqual([
      "  aaaa  bbbb",
      "        c",
      "  | x\ty",
      "  a     b",
      "        c",
    ]);
  });

  test("does not fold when the width is not given", () => {
    const lines = formatTable(
      [row("aaaa", "bbbb", "acme/afk-factory-extension")],
      FOLD,
    );

    expect(lines).toEqual(["  aaaa  bbbb  acme/afk-factory-extension"]);
  });
});

describe("markedCell", () => {
  test("puts the mark before the text on a terminal", () => {
    expect(markedCell(createStyle(false, true), "done", "完了").text).toBe(
      "✓ 完了",
    );
  });

  test("leaves the text alone when the output is not a terminal", () => {
    expect(markedCell(createStyle(false), "done", "完了").text).toBe("完了");
  });

  test("paints the mark and the text separately", () => {
    const cell = markedCell(
      createStyle(true),
      "done",
      "完了",
      (text) => `<${text}>`,
    );

    expect(cell.paint?.("✓ 完了")).toBe("\u001b[32m✓\u001b[39m <完了>");
  });

  test("paints a piece without the mark as the text", () => {
    const cell = markedCell(
      createStyle(true),
      "done",
      "完了",
      (text) => `<${text}>`,
    );

    expect(cell.paint?.("続き")).toBe("<続き>");
  });

  test("paints only the mark when there is no paint for the text", () => {
    const cell = markedCell(createStyle(true), "failed", "失敗");

    expect(cell.paint?.("✗ 失敗")).toBe("\u001b[31m✗\u001b[39m 失敗");
  });

  test("leaves a piece that is empty as it is", () => {
    const cell = markedCell(
      createStyle(true),
      "done",
      "完了",
      (text) => `<${text}>`,
    );

    expect(cell.paint?.("")).toBe("");
  });
});
