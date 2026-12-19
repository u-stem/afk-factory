/**
 * PR の文を、文字列で答えさせるときの、題の始まりを示す行。
 *
 * 道具を渡したまま答えさせる起動は、`--json-schema` を使えない(内蔵の道具が増え、キャッシュが書き直される)。
 * 代わりに、頼む文で決めた形の文字列で答えさせ、結果の文を読む(`parsePrTextAnswer`)。
 */
export const PR_TEXT_TITLE_MARKER = "===TITLE===";

/** PR の文を、文字列で答えさせるときの、本文の始まりを示す行。この行から後ろが、すべて本文である。 */
export const PR_TEXT_BODY_MARKER = "===BODY===";

// 改行を LF にそろえて、行に分ける。行の前後の空白は、呼ぶ側が比べるときに除く。
function linesOf(text: string): string[] {
  return text.replaceAll(/\r\n?/g, "\n").split("\n");
}

function isBlank(line: string): boolean {
  return line.trim() === "";
}

// 答え全体が、1つのコードの囲みに包まれていれば、囲みの行を除く。囲みの中の行は、そのまま返す。
// 先頭と末尾の空行を除いた最初と最後の行が、囲みの行のときだけである。閉じていない囲みは、包みとみなさない。
function unfenced(lines: readonly string[]): readonly string[] {
  const first = lines.findIndex((line) => !isBlank(line));
  const last = lines.findLastIndex((line) => !isBlank(line));
  if (first === -1 || last <= first) return lines;
  // `slice` と `join` で、範囲内の1行を取る。`first` と `last` は、行の番号なので、行がなくなることはない。
  const firstLine = lines.slice(first, first + 1).join("");
  const lastLine = lines.slice(last, last + 1).join("");
  return /^```[\w-]*$/.test(firstLine.trim()) && lastLine.trim() === "```"
    ? lines.slice(first + 1, last)
    : lines;
}

/**
 * 文字列の答えから、PR の題と本文を読む。
 *
 * 答えは、エージェントが書いた信頼しない文である。2つの行が決まった順にあり、題が1行で空でないときだけ読む。
 * - 題の始まりを示す行(`PR_TEXT_TITLE_MARKER`)の前の文は、前置きとして読み捨てる
 * - 答え全体が1つのコードの囲みに包まれていれば、囲みを除いて読む
 * - その行の後の最初の空でない行が題で、1行である。その次の空でない行が、本文の始まりを示す行(`PR_TEXT_BODY_MARKER`)である。間の空行は読み捨てる
 * - その行から後ろが、すべて本文である。本文の中に同じ行があっても、本文として読む
 *
 * 題と本文が文として使えるか(題が空でないか)は、呼ぶ側が形の検査で確かめる。
 *
 * @param text エージェントの最後の文。
 * @returns 読めた題と本文。決まった形でなければ undefined。
 */
export function parsePrTextAnswer(
  text: string,
): { readonly title: string; readonly body: string } | undefined {
  const lines = unfenced(linesOf(text));
  const start = lines.findIndex((line) => line.trim() === PR_TEXT_TITLE_MARKER);
  if (start === -1) return undefined;
  const afterMarker = lines.slice(start + 1);
  const titleAt = afterMarker.findIndex((line) => !isBlank(line));
  const title = afterMarker[titleAt]?.trim();
  if (
    title === undefined ||
    title === PR_TEXT_TITLE_MARKER ||
    title === PR_TEXT_BODY_MARKER
  ) {
    return undefined;
  }
  const afterTitle = afterMarker.slice(titleAt + 1);
  const bodyAt = afterTitle.findIndex((line) => !isBlank(line));
  if (afterTitle[bodyAt]?.trim() !== PR_TEXT_BODY_MARKER) return undefined;
  return {
    title,
    body: afterTitle
      .slice(bodyAt + 1)
      .join("\n")
      .trim(),
  };
}

/**
 * 文字列の答えから、題と本文の始まりを示す2つの行を除く。
 *
 * 決まった形で読めなかった答えを、代わりの本文にするときに使う。マーカーの行を、PR に載せないため。
 *
 * @param text エージェントの最後の文。
 * @returns 2つの行を除き、前後の空白を除いた文。
 */
export function withoutPrTextMarkers(text: string): string {
  return linesOf(text)
    .filter((line) => {
      const trimmed = line.trim();
      return (
        trimmed !== PR_TEXT_TITLE_MARKER && trimmed !== PR_TEXT_BODY_MARKER
      );
    })
    .join("\n")
    .trim();
}

// 前後の空白を除いた行が、囲みのない JSON の始まりに見えるか。
// `[` の次が文字の行は、Markdown のリンクなので、文として残す。`[1]:` と `[1](` も、JSON として読めないので残す。
function startsJson(line: string): boolean {
  if (line.startsWith("{")) return true;
  if (/^\[\d+\][(:]/.test(line)) return false;
  return /^\[(?:$|[\s{["\d\-\]])/.test(line);
}

/**
 * 文字列の答えから、コードの囲みと、JSON だけの答えを除いた文を返す。
 *
 * `json` の囲みで答えさせたのに、読めなかった答えの文のうち、人が読んでよい前置きだけを、代わりの文に使うときに使う。
 * 囲みの中の JSON を、人にも GitHub にも見せないため。
 * - 言語に関わらず、バッククォートとチルダのすべての囲みを、囲みの行ごと除く
 * - 閉じていない囲みは、その行から最後までを除く
 * - 除いた後の文で、JSON の始まりに見える最初の行から最後までを、囲みのない JSON とみなして除く
 *   - 前置きの後に続く JSON も、複数の行にわたる JSON も除くため
 *   - 行頭が `{` の行は、JSON の始まりである
 *   - 行頭が `[` の行は、その次が行末、空白、`{`、`[`、`"`、数字、`-`、`]` のどれかのときだけ、JSON の始まりである
 *   - `[文字` で始まる行(リンクなど)と、`[1]:` や `[1](` で始まる行(参照の定義、番号つきのリンク)は、文として残す
 *   - 行の途中にある `{` と `[` は、見ない
 *
 * @param text エージェントの最後の文。
 * @returns 前後の空白を除いた文。除くものしかなければ空文字。
 */
export function withoutJsonAnswer(text: string): string {
  let inFence = false;
  const kept = linesOf(text).filter((line) => {
    const trimmed = line.trim();
    const isFenceLine = trimmed.startsWith("```") || trimmed.startsWith("~~~");
    if (isFenceLine) inFence = !inFence;
    return !inFence && !isFenceLine;
  });
  const jsonAt = kept.findIndex((line) => startsJson(line.trim()));
  return (jsonAt === -1 ? kept : kept.slice(0, jsonAt)).join("\n").trim();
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
