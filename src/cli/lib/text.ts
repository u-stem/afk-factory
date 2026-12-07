/**
 * 端末に出す文字の扱い。幅の数え方と、信頼しない文字の洗い方を持つ。
 *
 * 幅は `Bun.stringWidth` で数える。日本語などの全角は 2、結合文字は 0 になる。
 */

const ELLIPSIS = "…";

// 文字を、見た目の1つのまとまり(書記素)ごとに分ける。絵文字や結合文字を、途中で切らないため。
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * 端末に出したときの幅を数える。
 *
 * @param text 数える文字列。
 * @returns 端末の桁数。全角は 2 桁。
 */
export function displayWidth(text: string): number {
  return Bun.stringWidth(text);
}

/**
 * 右に空白を足して、幅をそろえる。幅を超えていれば、そのまま返す。
 *
 * @param text 文字列。
 * @param width そろえる桁数。
 */
export function padEnd(text: string, width: number): string {
  return text + " ".repeat(Math.max(0, width - displayWidth(text)));
}

/**
 * 左に空白を足して、幅をそろえる。幅を超えていれば、そのまま返す。
 *
 * @param text 文字列。
 * @param width そろえる桁数。
 */
export function padStart(text: string, width: number): string {
  return " ".repeat(Math.max(0, width - displayWidth(text))) + text;
}

/**
 * 幅に収まるよう、末尾を省略記号に替えて切る。収まるなら、そのまま返す。
 *
 * 書記素の途中では切らない。省略記号も幅に数える。
 *
 * @param text 切る文字列。1行であること。
 * @param width 収める桁数。1 未満なら空文字を返す。
 * @returns 幅に収まる文字列。
 */
export function truncate(text: string, width: number): string {
  if (width < 1) return "";
  if (displayWidth(text) <= width) return text;
  const room = width - displayWidth(ELLIPSIS);
  let kept = "";
  let used = 0;
  for (const { segment } of graphemes.segment(text)) {
    const next = displayWidth(segment);
    if (used + next > room) break;
    kept += segment;
    used += next;
  }
  return kept + ELLIPSIS;
}

// 端末の制御に使える文字。改行とタブは、文の区切りに使うので、ここには含めない。
function isUnsafe(codePoint: number): boolean {
  return (
    (codePoint < 0x20 && codePoint !== 0x09 && codePoint !== 0x0a) ||
    (codePoint >= 0x7f && codePoint <= 0x9f) ||
    // 行と段落の区切り、向きを変える文字(文字の並びを偽る)。
    codePoint === 0x2028 ||
    codePoint === 0x2029 ||
    (codePoint >= 0x202a && codePoint <= 0x202e) ||
    (codePoint >= 0x2066 && codePoint <= 0x2069)
  );
}

/**
 * 端末の制御に使える文字を取り除く。改行とタブは残す。
 *
 * タイトルと説明は、利用者が書いたとは限らない(MCP の入口から別のセッションが足す)。
 * エスケープシーケンスをそのまま出すと、端末の表示を書き換えられるため、出す前に必ず通す。
 *
 * @param text 作業項目のタイトルや説明など、利用者が書いたとは限らない文字列。
 * @returns 制御文字を除いた文字列。
 */
export function stripControl(text: string): string {
  let safe = "";
  for (const char of text) {
    const codePoint = char.codePointAt(0);
    if (codePoint !== undefined && !isUnsafe(codePoint)) safe += char;
  }
  return safe;
}

/**
 * 1行にして出せる形にする。制御文字を除き、改行とタブを含む空白の連なりを、空白1つにする。
 *
 * @param text 作業項目のタイトルなど、利用者が書いたとは限らない文字列。
 * @returns 前後の空白のない1行。
 */
export function toOneLine(text: string): string {
  return stripControl(text).replaceAll(/\s+/g, " ").trim();
}
