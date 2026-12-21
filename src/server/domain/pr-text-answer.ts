/**
 * PR の文を、文字列で答えさせるときの、題の始まりを示す行。
 *
 * 道具を渡したまま答えさせる起動は、`--json-schema` を使えない(内蔵の道具が増え、キャッシュが書き直される)。
 * 代わりに、頼む文で決めた形の文字列で答えさせ、結果の文を読む(`parsePrTextAnswer`)。
 */
export const PR_TEXT_TITLE_MARKER = "===TITLE===";

/** PR の文を、文字列で答えさせるときの、本文の始まりを示す行。この行から後ろが、すべて本文である。 */
export const PR_TEXT_BODY_MARKER = "===BODY===";

/**
 * PR の文を、文字列で答えさせるときの、頼まれた範囲で入れなかった部分の始まりを示す行。
 *
 * 題の後、本文の始まりを示す行の前に置く。この行から、本文の始まりを示す行の前までが、入れなかった部分の JSON である。
 * 初期設定の PR の文は、この行を使わない。
 */
export const PR_TEXT_OMITTED_MARKER = "===OMITTED===";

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
 * - 題の次の空でない行が、入れなかった部分の始まりを示す行(`PR_TEXT_OMITTED_MARKER`)のときは、そこから本文の始まりを示す最初の行の前までを、入れなかった部分の文として読む
 * - 本文の始まりを示す行から後ろが、すべて本文である。本文の中に同じ行があっても、本文として読む
 *
 * 題と本文が文として使えるか(題が空でないか)と、入れなかった部分の文が読めるかは、呼ぶ側が形の検査で確かめる。
 *
 * @param text エージェントの最後の文。
 * @returns 読めた題と本文。入れなかった部分の始まりを示す行があれば、その文(`omitted`、前後の空白を除く)も持つ。決まった形でなければ undefined。
 */
export function parsePrTextAnswer(text: string):
  | {
      readonly title: string;
      readonly body: string;
      readonly omitted?: string;
    }
  | undefined {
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
  const nextAt = afterTitle.findIndex((line) => !isBlank(line));
  const omittedBlock = afterTitle[nextAt]?.trim() === PR_TEXT_OMITTED_MARKER;
  const bodyAt = omittedBlock
    ? afterTitle.findIndex(
        (line, index) => index > nextAt && line.trim() === PR_TEXT_BODY_MARKER,
      )
    : nextAt;
  if (afterTitle[bodyAt]?.trim() !== PR_TEXT_BODY_MARKER) return undefined;
  const body = afterTitle
    .slice(bodyAt + 1)
    .join("\n")
    .trim();
  if (!omittedBlock) return { title, body };
  return {
    title,
    body,
    omitted: afterTitle
      .slice(nextAt + 1, bodyAt)
      .join("\n")
      .trim(),
  };
}

/**
 * 文字列の答えから、題と、入れなかった部分と、本文の始まりを示す行を除く。
 *
 * 決まった形で読めなかった答えを、代わりの本文にするときに使う。マーカーの行を、PR に載せないため。
 * 入れなかった部分の印の行から、後に続く本文の印の行の前までも除く。その間は、入れなかった部分の JSON である。
 * 後に本文の印の行がなければ、入れなかった部分の印の行だけを除く。どこまでが JSON か分からず、本文を消さないため。
 *
 * @param text エージェントの最後の文。
 * @returns 印の行を除き、前後の空白を除いた文。
 */
export function withoutPrTextMarkers(text: string): string {
  const lines = linesOf(text);
  const isMarker = (line: string, marker: string) => line.trim() === marker;
  // 除く範囲の終わり(含めない)。入れなかった部分の印の行で、本文の印の行の位置にする。
  let skipUntil = -1;
  return lines
    .filter((line, index) => {
      if (index < skipUntil) return false;
      if (isMarker(line, PR_TEXT_OMITTED_MARKER)) {
        skipUntil = lines.findIndex(
          (later, at) => at > index && isMarker(later, PR_TEXT_BODY_MARKER),
        );
        return false;
      }
      return (
        !isMarker(line, PR_TEXT_TITLE_MARKER) &&
        !isMarker(line, PR_TEXT_BODY_MARKER)
      );
    })
    .join("\n")
    .trim();
}

// 行頭の引用の印(`>`)と空白を除く。囲みを引用の中に書かれても、囲みの行と見分けるため。
function withoutQuotePrefix(line: string): string {
  return line.replace(/^(?:\s*>)*\s*/, "");
}

// 行が、コードの囲みの行(バッククォートかチルダが3つ以上)か。
function isFenceLine(line: string): boolean {
  return /^(?:`{3,}|~{3,})/.test(line);
}

// 行が、囲みのない JSON の始まりに見えるか。
// `{` は、次が `"`、`}`、行末のときだけである。`{{template}}` や `{変数}` は、文として残す。
// `[` は、次が `{`、`[`、`"`、`]`、行末のとき、または、数字と区切りだけで行末に閉じるときだけである。
// `[1] foo` と `[2024-01-01] 記録` は、文として残す。
function startsJson(line: string): boolean {
  return (
    /^\{(?:["}]|$)/.test(line) || /^\[(?:[{["\]]|$|[\d,. -]*\]$)/.test(line)
  );
}

/**
 * 文字列の答えを、はっきり文だと言えるときだけ、そのまま返す。
 *
 * `json` の囲みで答えさせたのに、読めなかった答えの文を、代わりの文に使うときに使う。
 * 囲みの中の JSON を、人にも GitHub にも見せないため。囲みや JSON を除いて残すことはせず、疑わしければ空にする。
 * 次の行が1つでもあれば、文ではないとみなして空文字を返す。行の頭の引用の印(`>`)と空白は、除いて見る。
 * - コードの囲みの行(バッククォートかチルダが3つ以上で始まる行)。言語は問わない
 * - JSON の始まりに見える行
 *   - `{` の次が `"`、`}`、行末のどれかである行
 *   - `[` の次が `{`、`[`、`"`、`]`、行末のどれかである行
 *   - `[` の後が、数字、`,`、空白、`.`、`-` だけで、`]` で行末に閉じる行(`[1, 2]` や `[-1]`)
 *
 * `[1] foo`、`[注意] 重要`、`{{template}}`、リンク、表のような行は、文として残す。
 * 行の途中に書かれた JSON(`結論です。{"a":1}`)は、見ない。
 *
 * @param text エージェントの最後の文。
 * @returns 文なら、前後の空白を除いた文。そうでなければ空文字。
 */
export function proseOrNothing(text: string): string {
  const lines = linesOf(text).map((line) => withoutQuotePrefix(line));
  const isProse = !lines.some((line) => isFenceLine(line) || startsJson(line));
  return isProse ? linesOf(text).join("\n").trim() : "";
}

// 行が、言語に `json` を付けたコードの囲みの開きの行か。大文字と小文字は区別しない。
function isJsonFenceLine(line: string): boolean {
  return /^(?:`{3,}|~{3,})\s*json(?:\s|$)/i.test(line);
}

/**
 * 文字列の答えを、JSON を含まないと言えるときだけ、そのまま返す。
 *
 * `proseOrNothing` と違い、言語のない囲みや、ほかの言語の囲みは、文として残す。
 * コマンドの出力を囲みに入れた報告を、平文の報告に使うためである。
 * 次の行が1つでもあれば、空文字を返す。行の頭の引用の印(`>`)と空白は、除いて見る。
 * - 言語が `json` の囲みの開きの行
 * - JSON の始まりに見える行(`proseOrNothing` と同じ決まり)。囲みの中の行も見る
 *
 * @param text エージェントの最後の文。
 * @returns JSON を含まなければ、前後の空白を除いた文。そうでなければ空文字。
 */
export function proseWithoutJson(text: string): string {
  const lines = linesOf(text).map((line) => withoutQuotePrefix(line));
  const hasJson = lines.some(
    (line) => isJsonFenceLine(line) || startsJson(line),
  );
  return hasJson ? "" : linesOf(text).join("\n").trim();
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
