/**
 * PR の文を、文字列で答えさせるときの、題の始まりを示す行。
 *
 * 道具を渡したまま答えさせる起動は、`--json-schema` を使えない(内蔵の道具が増え、キャッシュが書き直される)。
 * 代わりに、頼む文で決めた形の文字列で答えさせ、結果の文を読む(`parsePrTextAnswer`)。
 */
export const PR_TEXT_TITLE_MARKER = "===TITLE===";

/** PR の文を、文字列で答えさせるときの、本文の始まりを示す行。この行から後ろが、すべて本文である。 */
export const PR_TEXT_BODY_MARKER = "===BODY===";

// 行の前後の空白は許す。行ごとに比べるので、本文の中の同じ文字の並びとは、行の頭で見分けない。
function linesOf(text: string): string[] {
  return text.replaceAll(/\r\n?/g, "\n").split("\n");
}

/**
 * 文字列の答えから、PR の題と本文を読む。
 *
 * 答えは、エージェントが書いた信頼しない文である。決まった形のときだけ読み、外れたら読まない。
 * - 先頭の空行を除いた最初の行が、題の始まりを示す行(`PR_TEXT_TITLE_MARKER`)である
 * - 次の1行が題で、空でない。その次の行が、本文の始まりを示す行(`PR_TEXT_BODY_MARKER`)である
 * - その行から後ろが、すべて本文である。本文の中に同じ行があっても、本文として読む
 * - 前置きと後書きは許さない。囲みの中の答えも読まない
 *
 * 題と本文が文として使えるか(題が空でないか)は、呼ぶ側が形の検査で確かめる。
 *
 * @param text エージェントの最後の文。
 * @returns 読めた題と本文。決まった形でなければ undefined。
 */
export function parsePrTextAnswer(
  text: string,
): { readonly title: string; readonly body: string } | undefined {
  const lines = linesOf(text);
  const first = lines.findIndex((line) => line.trim() !== "");
  if (first === -1 || lines[first]?.trim() !== PR_TEXT_TITLE_MARKER) {
    return undefined;
  }
  const title = lines[first + 1]?.trim();
  if (title === undefined || title === "") return undefined;
  if (lines[first + 2]?.trim() !== PR_TEXT_BODY_MARKER) return undefined;
  return {
    title,
    body: lines
      .slice(first + 3)
      .join("\n")
      .trim(),
  };
}

const JSON_FENCE_OPEN = "```json";
const JSON_FENCE_CLOSE = "```";

/**
 * 文字列の答えから、`json` の囲みの中の JSON を読む。
 *
 * 答えは、エージェントが書いた信頼しない文である。囲みがちょうど1つで、閉じていて、中が JSON のときだけ読む。
 * 囲みの前後の文は読まない。JSON の文字列の中の改行は `\n` と書かれるので、本文の中のコードの囲みは、行の頭に現れない。
 * 中身の形は、呼ぶ側が検査する。
 *
 * @param text エージェントの最後の文。
 * @returns 読めた値。囲みが0個か2個以上、閉じていない、JSON として読めないときは undefined。
 */
export function parseJsonAnswer(text: string): unknown {
  const lines = linesOf(text);
  const opens = lines.flatMap((line, index) =>
    line.trim() === JSON_FENCE_OPEN ? [index] : [],
  );
  const [open] = opens;
  if (opens.length !== 1 || open === undefined) return undefined;
  const close = lines.findIndex(
    (line, index) => index > open && line.trim() === JSON_FENCE_CLOSE,
  );
  if (close === -1) return undefined;
  try {
    return JSON.parse(lines.slice(open + 1, close).join("\n"));
  } catch {
    return undefined;
  }
}
