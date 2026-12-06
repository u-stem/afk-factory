/** 標準入力の走査に渡す文の1つ。 */
export type Segment = { readonly text: string };

// 標準入力の先頭に置く1行。
// `gitleaks stdin` は、入力がファイルの形式の印(`%PDF-` など)で始まると、入力ぜんたいを走査しない。
// 文の先頭を、その印にされないために、無害な行を先に置く。
const LEAD_LINE = "afk-factory leak scan";

/**
 * 複数の文を、空の行で区切って1つの標準入力にする。
 *
 * 先頭に、文ではない1行を置く。`locateLine` は、その分を数える。
 *
 * @param segments 渡す文。
 * @returns gitleaks の標準入力に渡す文字列。
 */
export function joinTexts(segments: readonly Segment[]): string {
  return `${LEAD_LINE}\n${segments.map((segment) => segment.text).join("\n\n")}`;
}

/**
 * `joinTexts` でつないだ標準入力の行から、どの文の何行目かを引く。
 *
 * その行より前で最も後に始まる文に付ける。先頭の1行は数えない。区切りの空の行は、前の文の続きとして数える。
 * 複数行に渡る値が文をまたいでも、始まりの文に付く。
 *
 * @param segments `joinTexts` に渡した文。1つ以上。
 * @param line 標準入力の行。1 から数える。
 * @returns 文と、その文の中の行(1 から数える)。
 */
export function locateLine<T extends Segment>(
  segments: readonly [T, ...T[]],
  line: number,
): { readonly segment: T; readonly line: number } {
  let found = { segment: segments[0], line };
  // 先頭の1行(`joinTexts` が置く)の次の行から、最初の文が始まる。
  let start = 2;
  for (const segment of segments) {
    if (start > line) break;
    found = { segment, line: line - start + 1 };
    start += segment.text.split("\n").length + 1;
  }
  return found;
}

/**
 * 配列に1つ以上の要素があるかを確かめる。
 *
 * @param items 確かめる配列。
 */
export function nonEmpty<T>(
  items: readonly T[],
): items is readonly [T, ...T[]] {
  return items.length > 0;
}
