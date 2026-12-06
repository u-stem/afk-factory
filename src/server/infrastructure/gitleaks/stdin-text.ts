/** 標準入力の走査に渡す文の1つ。 */
export type Segment = { readonly text: string };

/** 標準入力の走査の、見張りの行に当たるルールの ID。 */
export const CANARY_RULE_ID = "afk-factory-canary";

// 見張りの行。ファクトリーのルールだけが当たる、決まった文字列。
const CANARY = "afk-factory-canary-3f9a1c5e7b2d4086a1e3c7f95b0d2a64";

// 1回の `gitleaks stdin` に渡す入力の上限(UTF-8 のバイト数)。見張りの行と区切りも含める。
// gitleaks は標準入力を 100 KB ずつ読み、続きの最大 25 KB から空の行を探して、そこで切る。
// 空の行がなければ行の途中で切り、境目をまたぐ値を見落とす。見張りの行は両方出るので、見張りでは気づけない。
// 上限を 1 回目の読み出し(100 KB)より十分に小さくし、入力が1つのかたまりに収まるようにする。
// 1 回目の読み出しは、標準入力に届いている分だけになりうる。届いた分と続きの 25 KB で入力の全体になれば、1つのかたまりに収まる。
// 64 KiB の1行の入力の末尾の値と、両方の見張りが報告に出ることを、gitleaks 8.30.1 で確かめた(Bun が渡す標準入力はソケットで、子が読む前に全体が届いていた)。
const STDIN_LIMIT_BYTES = 65_536;

// 見張りの1行のバイト数。見張りは ASCII なので、文字数と同じ。
const CANARY_BYTES = CANARY.length;

/**
 * 標準入力の走査に渡す設定。組み込みのルールに、見張りの行だけに当たるルールを足す。
 *
 * `gitleaks stdin` は、入力がファイルの形式(`%PDF-` など)に見えると、入力ぜんたいを走査せずに終わる。
 * 形式の印は、先頭だけでなく、先頭のかたまりの中の決まった位置(`ustar` は 257 バイト目など)にも置ける。
 * 文は、エージェントが書くので、印を置かれうる。
 * そこで、入力の最初の行と最後の行に見張りを置き、両方が報告に出たときだけ、入力を飛ばさなかったとみなす。
 * 見張りでは、入力を途中で切って値を見落としたことには気づけない。それは、入力の上限で防ぐ(`batchSegments`)。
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
 * 長さは確かめない。文は、先に `batchSegments` で上限に収まるように分ける。
 *
 * @param segments 渡す文。
 * @returns gitleaks の標準入力に渡す文字列。
 */
export function joinTexts(segments: readonly Segment[]): string {
  return `${CANARY}\n${segments.map((segment) => segment.text).join("\n\n")}\n\n${CANARY}`;
}

/**
 * 文を順に、1回の `gitleaks stdin` の入力が上限(64 KiB)に収まるだけまとめる。
 *
 * まとまりごとに、`joinTexts` の入力(見張りの行と区切りを含む)のバイト数が上限を超えない。
 * 1つの文だけで上限を超えるときは、分けずに諦める。文の途中で切ると、境目をまたぐ値を見落とすため。
 *
 * @param segments 走査する文。順は保つ。
 * @returns まとまりの並び。上限を超える文があれば undefined。
 */
export function batchSegments<T extends Segment>(
  segments: readonly [T, ...T[]],
): readonly (readonly [T, ...T[]])[] | undefined {
  const encoder = new TextEncoder();
  // 文の外の部分のバイト数。先頭の見張りと改行、末尾の見張り。文ごとの区切りの2バイトは、文の側で数える。
  const frame = 2 * CANARY_BYTES + 1;
  const batches: (readonly [T, ...T[]])[] = [];
  let current: [T, ...T[]] | undefined;
  let size = frame;
  for (const segment of segments) {
    const bytes = encoder.encode(segment.text).length + 2;
    if (frame + bytes > STDIN_LIMIT_BYTES) return undefined;
    if (current !== undefined && size + bytes <= STDIN_LIMIT_BYTES) {
      current.push(segment);
      size += bytes;
    } else {
      current = [segment];
      batches.push(current);
      size = frame + bytes;
    }
  }
  return batches;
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
