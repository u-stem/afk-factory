/** 標準入力の走査に渡す文の1つ。 */
export type Segment = { readonly text: string };

/** 標準入力の走査の、見張りの行に当たるルールの ID。 */
export const CANARY_RULE_ID = "afk-factory-canary";

// 見張りの行。ファクトリーのルールだけが当たる、決まった文字列。
const CANARY = "afk-factory-canary-3f9a1c5e7b2d4086a1e3c7f95b0d2a64";

/**
 * 標準入力の走査に渡す設定。組み込みのルールに、見張りの行だけに当たるルールを足す。
 *
 * `gitleaks stdin` は、入力がファイルの形式(`%PDF-` など)に見えると、入力ぜんたいを走査せずに終わる。
 * 形式の印は、先頭だけでなく、先頭のかたまりの中の決まった位置(`ustar` は 257 バイト目など)にも置ける。
 * 文は、エージェントが書くので、印を置かれうる。
 * そこで、入力の最初の行と最後の行に見張りを置き、両方が報告に出たときだけ、全体を走査したとみなす。
 */
export const STDIN_CONFIG = [
  "[extend]",
  "useDefault = true",
  "",
  "[[rules]]",
  `id = "${CANARY_RULE_ID}"`,
  'description = "afk-factory canary line"',
  `regex = '''${CANARY}'''`,
  "",
].join("\n");

/**
 * 複数の文を、空の行で区切って1つの標準入力にする。
 *
 * 先頭に見張りの1行、末尾に空の行と見張りの1行を置く。`locateLine` は、先頭の1行を数える。
 *
 * @param segments 渡す文。
 * @returns gitleaks の標準入力に渡す文字列。
 */
export function joinTexts(segments: readonly Segment[]): string {
  return `${CANARY}\n${segments.map((segment) => segment.text).join("\n\n")}\n\n${CANARY}`;
}

/**
 * 標準入力の行数。末尾の見張りの行の番号になる。
 *
 * @param input `joinTexts` の結果。
 * @returns 行数。
 */
export function lineCount(input: string): number {
  return input.split("\n").length;
}

/**
 * `joinTexts` でつないだ標準入力の行から、どの文の何行目かを引く。
 *
 * その行より前で最も後に始まる文に付ける。先頭の見張りの行は数えない。末尾の見張りの行は、最後の文の続きとして数える。区切りの空の行は、前の文の続きとして数える。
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
  // 先頭の見張りの行(`joinTexts` が置く)の次の行から、最初の文が始まる。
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
