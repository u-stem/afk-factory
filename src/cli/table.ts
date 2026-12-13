import { valueAt } from "@/cli/lib/array";
import { displayWidth, toOneLine, truncate } from "@/cli/lib/text";

/** 表の1つのセル。`paint` は、幅を数えた後に文字へ掛ける装飾(色や薄さ)。 */
export type Cell = {
  readonly text: string;
  readonly paint?: ((text: string) => string) | undefined;
};

/** 表の1行。`note` は、行の下に、伸び縮みする列の位置から書く補足。 */
export type Row = {
  readonly cells: readonly Cell[];
  readonly note?: Cell;
};

type TableOptions = {
  /** 各列の寄せ。 */
  readonly align: readonly ("left" | "right")[];
  /** 幅が足りないときに、省略記号で切る列の番号。 */
  readonly flex: number;
  /** 行の頭に置く字下げ。 */
  readonly indent: string;
  /** 収める桁数。undefined なら切らない。 */
  readonly width: number | undefined;
  /** 各列の最小の幅。別々に整える複数の表で、列をそろえるのに使う(`columnWidths`)。 */
  readonly minWidths?: readonly number[];
};

// 列と列の間の空白。
const GAP = "  ";

const NO_CELL: Cell = { text: "" };
const NO_ROW: Row = { cells: [] };
const NO_WIDTHS: readonly number[] = [];

// 切る列を、これより狭くはしない。
// 端末が、固定の列とこの幅を足した桁数より狭いと、行は端末の幅を超える。そのときは、折り返しを端末に任せる。
const MIN_FLEX_WIDTH = 8;

// セルは、1行にして出す。複数行の文字列(サーバーが返したタイトルなど)が、表の行を偽れないようにするため。
function oneLine(cell: Cell): Cell {
  return { ...cell, text: toOneLine(cell.text) };
}

function oneLineRow(row: Row): Row {
  return {
    ...row,
    cells: row.cells.map(oneLine),
    ...(row.note === undefined ? {} : { note: oneLine(row.note) }),
  };
}

// 空の文字には、装飾を掛けない。行の終わりの空白を、あとで除けるようにするため。
function paintOf(cell: Cell, text: string): string {
  return cell.paint === undefined || text === "" ? text : cell.paint(text);
}

/**
 * 表の各列の幅(セルの文字の最も広いもの)を数える。
 *
 * @param rows 表の行。
 * @returns 列ごとの桁数。行がなければ空。
 */
export function columnWidths(rows: readonly Row[]): number[] {
  const lines = rows.map(oneLineRow);
  const first = valueAt(lines, 0, NO_ROW);
  return first.cells.map((_, column) =>
    Math.max(
      ...lines.map((row) =>
        displayWidth(valueAt(row.cells, column, NO_CELL).text),
      ),
    ),
  );
}

/**
 * 表を、行の文字列にする。列の幅は、全角を2桁と数えてそろえる。
 *
 * 幅が決まっていて収まらないときは、`flex` の列だけを、省略記号で切って収める。
 * 幅が決まっていなければ(パイプやファイル)、切らない。行の終わりに空白は残さない。
 *
 * @param rows 表の行。どの行も同じ数のセルを持つこと。
 * @param options 寄せ、切る列、字下げ、収める桁数。
 * @returns 出力する行。`note` のある行は、本体の行の次に補足の行が続く。
 */
export function formatTable(
  source: readonly Row[],
  options: TableOptions,
): string[] {
  const rows = source.map(oneLineRow);
  const widths = columnWidths(rows).map((width, column) =>
    Math.max(width, valueAt(options.minWidths ?? NO_WIDTHS, column, 0)),
  );
  const flexWidth = valueAt(widths, options.flex, 0);
  const fixed =
    displayWidth(options.indent) +
    widths.reduce((sum, width) => sum + width, 0) -
    flexWidth +
    GAP.length * (widths.length - 1);
  const room =
    options.width === undefined
      ? flexWidth
      : Math.min(flexWidth, Math.max(MIN_FLEX_WIDTH, options.width - fixed));
  const shown = widths.map((width, column) =>
    column === options.flex ? room : width,
  );
  const noteIndent =
    options.indent.length +
    shown.slice(0, options.flex).reduce((sum, w) => sum + w + GAP.length, 0);

  return rows.flatMap((row) => {
    const line = row.cells
      .map((cell, column) => {
        const width = valueAt(shown, column, 0);
        const text =
          column === options.flex ? truncate(cell.text, width) : cell.text;
        const painted = paintOf(cell, text);
        const gap = " ".repeat(Math.max(0, width - displayWidth(text)));
        // 最後の列の右には、空白を足さない。右に寄せる列だけは、左に足してそろえる。
        if (column === row.cells.length - 1) {
          return options.align[column] === "right" ? gap + painted : painted;
        }
        return options.align[column] === "right"
          ? gap + painted
          : painted + gap;
      })
      .join(GAP);
    const lines = [(options.indent + line).trimEnd()];
    if (row.note !== undefined) {
      const noteRoom =
        options.width === undefined
          ? undefined
          : Math.max(MIN_FLEX_WIDTH, options.width - noteIndent);
      const text =
        noteRoom === undefined
          ? row.note.text
          : truncate(row.note.text, noteRoom);
      lines.push(" ".repeat(noteIndent) + paintOf(row.note, text));
    }
    return lines;
  });
}

/**
 * 見出しと値の組を、見出しの幅をそろえて並べる。
 *
 * @param pairs 見出しと値。値がないものは呼び出し側で除く。
 * @param indent 行の頭に置く字下げ。
 * @returns 出力する行。
 */
export function formatPairs(
  source: readonly (readonly [label: Cell, value: Cell])[],
  indent = "",
): string[] {
  const pairs = source.map(
    ([label, value]) => [oneLine(label), oneLine(value)] as const,
  );
  const labelWidth = Math.max(
    ...pairs.map(([label]) => displayWidth(label.text)),
  );
  return pairs.map(([label, value]) =>
    `${indent}${paintOf(label, label.text)}${" ".repeat(labelWidth - displayWidth(label.text))}  ${paintOf(value, value.text)}`.trimEnd(),
  );
}
