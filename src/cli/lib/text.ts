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

// 端末の制御や、文字の並びの偽装に使える文字。
// 制御文字(Cc: 端末の制御、DEL、C1)、書式文字(Cf: 向きを変える文字、ゼロ幅の文字、タグ文字)、行と段落の区切り(Zl、Zp)と、
// 空白に見える Hangul の埋め文字(U+3164)、Mongolian の母音区切り(U+180E)である。
const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u{3164}\u{180e}]/gu;

// 残す文字。改行とタブは、複数行の文(説明)に使う。U+200C と U+200D は、絵文字(家族、肌の色など)とインド系の文字の結合に使う。
const KEPT: ReadonlySet<string> = new Set(["\t", "\n", "\u{200c}", "\u{200d}"]);

/**
 * 端末の制御に使える文字と、文字の並びを偽れる文字を取り除く。改行とタブは残す。
 *
 * サーバーが返す文字列は、利用者が書いたとは限らない(MCP の入口から別のセッションが足す)。
 * エスケープシーケンスをそのまま出すと、端末の表示を書き換えられるため、出す前に必ず通す。
 * 出す前に通す決まりは、`safe.ts` の `toSafe` が守る。
 *
 * @param text サーバーが返した文字列など、利用者が書いたとは限らない文字列。
 * @returns 取り除いた文字列。
 */
export function stripControl(text: string): string {
  return text.replaceAll(UNSAFE, (char) => (KEPT.has(char) ? char : ""));
}

// JSON の文字列の中で、そのまま出さない文字を、`\uXXXX` に直す。構造の改行は、文字列の中に現れないので、直さない。
function jsonEscape(char: string): string {
  if (char === "\n") return char;
  return Array.from(
    { length: char.length },
    (_, index) => `\\u${char.charCodeAt(index).toString(16).padStart(4, "0")}`,
  ).join("");
}

/**
 * JSON の文字列の中の、端末の制御に使える文字と、文字の並びを偽れる文字を、`\uXXXX` に直す。
 *
 * 読み戻した値は変わらない。`JSON.stringify` は、DEL、C1、行と段落の区切り、向きを変える文字、タグ文字などを、そのまま出す。
 * そのまま端末に出すと、表示を書き換えられるので、`--json` の出力は、これを通す。
 *
 * @param json `JSON.stringify` が返した文字列。
 * @returns 直した文字列。
 */
export function escapeJson(json: string): string {
  return json.replaceAll(UNSAFE, jsonEscape);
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

/**
 * 1行の文字列を、幅に収まるよう、書記素の境目で折る。
 *
 * 端末は、幅を超えた文字を、次の行の頭に送る。折り返された先は、行の頭の飾り(左の線など)から外れるので、
 * 飾りを付ける側が、先に折って、折った行ごとに飾りを付ける。
 *
 * @param text 折る文字列。1行であること。
 * @param width 1行の桁数。1 未満なら折らない。
 * @returns 折った行。幅に収まるなら、そのまま1行。1つの書記素が幅より広いときは、それだけで1行にする。
 */
export function wrapText(text: string, width: number): string[] {
  if (width < 1 || displayWidth(text) <= width) return [text];
  const lines: string[] = [];
  let line = "";
  let used = 0;
  for (const { segment } of graphemes.segment(text)) {
    const next = displayWidth(segment);
    if (used > 0 && used + next > width) {
      lines.push(line);
      line = "";
      used = 0;
    }
    line += segment;
    used += next;
  }
  lines.push(line);
  return lines;
}

/**
 * 利用者が書いた値を、誤りの文に添える形にする。制御文字を除いて1行にし、長ければ切る。
 *
 * @param text 利用者が書いた値(`AFK_FACTORY_URL` や、コマンドの名前など)。
 * @param width 収める桁数。
 */
export function excerpt(text: string, width = 60): string {
  return truncate(toOneLine(text), width);
}
