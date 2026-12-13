import { describe, expect, test } from "bun:test";

import { createStyle } from "@/cli/lib/style";
import { displayWidth } from "@/cli/lib/text";
import {
  type Cell,
  columnWidths,
  formatPairs,
  formatTable,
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
