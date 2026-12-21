import { valueAt } from "@/cli/lib/array";
import { MARK_GLYPHS, type MarkKind, type Style } from "@/cli/lib/style";
import { displayWidth, toOneLine, truncate } from "@/cli/lib/text";
import { longestWord, wrapKeepingWords } from "@/cli/lib/wrap";

/** 表の1つのセル。`paint` は、幅を数えた後に文字へ掛ける装飾(色や薄さ)。 */
export type Cell = {
  readonly text: string;
  readonly paint?: ((text: string) => string) | undefined;
};

/**
 * 表の1行。`note` は、行の下に、伸び縮みする列の位置から書く補足。
 * `after` は、補足のさらに下に、そのまま足す行である。表は、幅をそろえず、1行にも直さない。呼ぶ側が、洗って、字下げしてから渡す。
 */
export type Row = {
  readonly cells: readonly Cell[];
  readonly note?: Cell;
  readonly after?: readonly string[];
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
  /**
   * 幅が足りないときの扱い。`truncate` は、伸び縮みする列を、省略記号で切る。
   * `wrap` は、伸び縮みする列と補足を、切らずに、下の行へ折る。語の途中では折らない。既定は `truncate` である。
   */
  readonly overflow?: "truncate" | "wrap" | undefined;
  /**
   * 幅が足りないとき、この番号の列から後ろを、行の下の1行に移す。
   * 伸び縮みする列を、最も狭くしても収まらないときだけ移す。幅が決まっていなければ、移さない。
   */
  readonly fold?: number;
};

// 列と列の間の空白。
const GAP = "  ";

const NO_CELL: Cell = { text: "" };
const NO_ROW: Row = { cells: [] };
const NO_WIDTHS: readonly number[] = [];

// 切る列を、これより狭くはしない。
// 端末が、固定の列とこの幅を足した桁数より狭いと、行は端末の幅を超える。そのときは、折り返しを端末に任せる。
const MIN_FLEX_WIDTH = 8;

// 折る列を、これより狭くはしない。狭すぎると、1行に数文字しか入らず、読めない。
const MIN_WRAP_WIDTH = 12;

// 折る列が、これより狭くなるときは、`fold` の列から後ろを、下の行に移す。移せない表は、`MIN_WRAP_WIDTH` まで折る。
const FOLD_WRAP_WIDTH = 24;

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
 * 印を付けたセルを作る。印は、文字の頭に1桁で置く。
 *
 * 印の色は、幅を数えた後に掛ける。端末に出さないとき(印を付けないとき)は、文字だけのセルになる。
 *
 * @param style 装飾の組。
 * @param kind 印の種類。
 * @param text 印の後ろに続ける文字。
 * @param paint 文字に掛ける装飾。印には掛けない。
 */
export function markedCell(
  style: Style,
  kind: MarkKind,
  text: string,
  paint?: (text: string) => string,
): Cell {
  if (!style.marked) return { text, paint };
  const glyph = MARK_GLYPHS[kind];
  return {
    text: `${glyph} ${text}`,
    // 折った行の続きには、印が付かない。頭に印があるときだけ、印に色を掛ける。
    paint: (line) => {
      if (!line.startsWith(`${glyph} `)) return paintText(paint, line);
      return `${style.mark(kind)} ${paintText(paint, line.slice(glyph.length + 1))}`;
    },
  };
}

function paintText(
  paint: ((text: string) => string) | undefined,
  text: string,
): string {
  return paint === undefined || text === "" ? text : paint(text);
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

// 表の幅の割り振り。伸び縮みする列が、収まる幅(`room`)と、固定の列が使う幅(`fixed`)。
function layoutOf(rows: readonly Row[], options: TableOptions) {
  const widths = columnWidths(rows).map((width, column) =>
    Math.max(width, valueAt(options.minWidths ?? NO_WIDTHS, column, 0)),
  );
  const flexWidth = valueAt(widths, options.flex, 0);
  const fixed =
    displayWidth(options.indent) +
    widths.reduce((sum, width) => sum + width, 0) -
    flexWidth +
    GAP.length * (widths.length - 1);
  // 折る列は、最も広い語より狭くしない。語を切らないためである。
  const widestWord = Math.max(
    0,
    ...rows.map((row) =>
      longestWord(valueAt(row.cells, options.flex, NO_CELL).text),
    ),
  );
  const least =
    options.overflow === "wrap"
      ? Math.max(MIN_WRAP_WIDTH, widestWord)
      : MIN_FLEX_WIDTH;
  const room =
    options.width === undefined
      ? flexWidth
      : Math.min(flexWidth, Math.max(least, options.width - fixed));
  const shown = widths.map((width, column) =>
    column === options.flex ? room : width,
  );
  const foldAt =
    options.overflow === "wrap"
      ? Math.max(FOLD_WRAP_WIDTH, widestWord)
      : MIN_FLEX_WIDTH;
  return { flexWidth, fixed, least, foldAt, room, shown };
}

// 1つの列から後ろを、下の行に移した表にする。上の行と下の行の列は、別々にそろえる。
function foldedTable(
  rows: readonly Row[],
  options: TableOptions,
  fold: number,
): string[] {
  // 補足は、伸び縮みする列のある側に付ける。
  const noteOnTop = options.flex < fold;
  const withNote = (row: Row, cells: readonly Cell[], onThisSide: boolean) => ({
    cells,
    ...(row.note === undefined || !onThisSide ? {} : { note: row.note }),
  });
  // そのまま足す行は、行の最後(下の行の後ろ)に置く。
  const top = rows.map((row) =>
    withNote(row, row.cells.slice(0, fold), noteOnTop),
  );
  const bottom = rows.map((row) => ({
    ...withNote(row, row.cells.slice(fold), !noteOnTop),
    ...(row.after === undefined ? {} : { after: row.after }),
  }));
  const topWidths = columnWidths(top);
  const bottomWidths = columnWidths(bottom);
  // 下の行は、2つ目の列の位置から書く。
  const lowerIndent =
    " ".repeat(displayWidth(options.indent)) +
    " ".repeat(valueAt(topWidths, 0, 0) + GAP.length);
  const common = { width: options.width, overflow: options.overflow };
  return rows.flatMap((_, index) => [
    ...formatTable(top.slice(index, index + 1), {
      ...common,
      align: options.align.slice(0, fold),
      flex: options.flex,
      indent: options.indent,
      minWidths: topWidths,
    }),
    ...formatTable(bottom.slice(index, index + 1), {
      ...common,
      align: options.align.slice(fold),
      flex: options.flex - fold,
      indent: lowerIndent,
      minWidths: bottomWidths,
    }),
  ]);
}

/**
 * 表を、行の文字列にする。列の幅は、全角を2桁と数えてそろえる。
 *
 * 幅が決まっていて収まらないときは、`flex` の列だけを、省略記号で切って収める。
 * `overflow` が `wrap` なら、切らずに、下の行へ折る。補足(`note`)も、同じように扱う。
 * それでも収まらず、`fold` があれば、その列から後ろを、行の下の1行に移す。
 * 幅が決まっていなければ(パイプやファイル)、切らない。行の終わりに空白は残さない。
 *
 * @param rows 表の行。どの行も同じ数のセルを持つこと。
 * @param options 寄せ、切る列、字下げ、収める桁数。
 * @returns 出力する行。`note` のある行は、本体の行の次に補足の行が続く。`after` は、その後ろに続く。
 */
export function formatTable(
  source: readonly Row[],
  options: TableOptions,
): string[] {
  const rows = source.map(oneLineRow);
  const { flexWidth, fixed, least, foldAt, room, shown } = layoutOf(
    rows,
    options,
  );
  if (
    options.fold !== undefined &&
    options.width !== undefined &&
    fixed + Math.min(flexWidth, foldAt) > options.width
  ) {
    return foldedTable(rows, options, options.fold);
  }
  const wrapped = options.overflow === "wrap";
  const noteIndent =
    options.indent.length +
    shown.slice(0, options.flex).reduce((sum, w) => sum + w + GAP.length, 0);

  // 1行分のセルを、列の幅にそろえて、1つの文字列にする。
  const lineOf = (cells: readonly { cell: Cell; text: string }[]) =>
    (
      options.indent +
      cells
        .map(({ cell, text }, column) => {
          const width = valueAt(shown, column, 0);
          const painted = paintOf(cell, text);
          const gap = " ".repeat(Math.max(0, width - displayWidth(text)));
          // 最後の列の右には、空白を足さない。右に寄せる列だけは、左に足してそろえる。
          if (column === cells.length - 1) {
            return options.align[column] === "right" ? gap + painted : painted;
          }
          return options.align[column] === "right"
            ? gap + painted
            : painted + gap;
        })
        .join(GAP)
    ).trimEnd();

  return rows.flatMap((row) => {
    const flexCell = valueAt(row.cells, options.flex, NO_CELL);
    // 伸び縮みする列の文字。折るときは、何行かになる。
    const flexLines = wrapped
      ? wrapKeepingWords(flexCell.text, room)
      : [truncate(flexCell.text, room)];
    const cellsAt = (index: number) =>
      row.cells.map((cell, column) => {
        if (column === options.flex) {
          return { cell, text: valueAt(flexLines, index, "") };
        }
        return index === 0
          ? { cell, text: cell.text }
          : { cell: NO_CELL, text: "" };
      });
    const lines = flexLines.map((_, index) => lineOf(cellsAt(index)));
    if (row.note !== undefined) {
      const noteRoom =
        options.width === undefined
          ? undefined
          : Math.max(least, options.width - noteIndent);
      const texts =
        noteRoom === undefined
          ? [row.note.text]
          : wrapped
            ? wrapKeepingWords(row.note.text, noteRoom)
            : [truncate(row.note.text, noteRoom)];
      for (const text of texts) {
        lines.push(" ".repeat(noteIndent) + paintOf(row.note, text));
      }
    }
    if (row.after !== undefined) lines.push(...row.after);
    return lines;
  });
}

/**
 * 見出しと値の組を、見出しの幅をそろえて並べる。
 *
 * 幅が決まっていれば、値が収まらないとき、値の位置に揃えて下の行へ折る。語は切らない。
 *
 * @param pairs 見出しと値。値がないものは呼び出し側で除く。
 * @param indent 行の頭に置く字下げ。
 * @param width 収める桁数。undefined なら折らない。
 * @returns 出力する行。
 */
export function formatPairs(
  source: readonly (readonly [label: Cell, value: Cell])[],
  indent = "",
  width?: number,
): string[] {
  const pairs = source.map(
    ([label, value]) => [oneLine(label), oneLine(value)] as const,
  );
  const labelWidth = Math.max(
    ...pairs.map(([label]) => displayWidth(label.text)),
  );
  const valueIndent = displayWidth(indent) + labelWidth + GAP.length;
  return pairs.flatMap(([label, value]) => {
    const pieces =
      width === undefined
        ? [value.text]
        : wrapKeepingWords(value.text, width - valueIndent);
    const head = `${indent}${paintOf(label, label.text)}${" ".repeat(labelWidth - displayWidth(label.text))}${GAP}`;
    return pieces.map((piece, index) =>
      `${index === 0 ? head : " ".repeat(valueIndent)}${paintOf(value, piece)}`.trimEnd(),
    );
  });
}
