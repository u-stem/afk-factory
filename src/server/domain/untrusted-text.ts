/**
 * 信頼しない文の1つ。`label` は区切りの名前で、英小文字、数字、ハイフンだけで書く。
 *
 * `note` は、ファクトリーが書く1行で、区切りの外の、区切りの直前に置く。番号や出どころなど、中身に書かせたくない印に使う。
 */
export type UntrustedPart = {
  readonly label: string;
  readonly text: string;
  readonly note?: string;
};

/**
 * 信頼しない文を、決まった長さに切る。
 *
 * 長さは、コードポイントの数で数える。サロゲートペアを、途中で切らないため。
 * 切ったかどうかを一緒に返す。切ったことは、区切りの外に、ファクトリーが書くため。
 *
 * @param text 切る文。
 * @param max 残す長さの上限(コードポイントの数)。
 * @param keep どちら側を残すか。`start` は先頭、`end` は末尾。
 */
export function truncateText(
  text: string,
  max: number,
  keep: "start" | "end",
): { readonly text: string; readonly truncated: boolean } {
  const points = Array.from(text);
  if (points.length <= max) return { text, truncated: false };
  // 末尾は、始めからの位置で切る。`slice(-max)` は、上限が 0 のとき、全文を返すため。
  const kept =
    keep === "start" ? points.slice(0, max) : points.slice(points.length - max);
  return { text: kept.join(""), truncated: true };
}

/**
 * 信頼しない文から、制御文字と、見えない書式の文字を除く。
 *
 * 除くのは、端末の操作(ESC など)と、文字の並びを偽る向きの文字(U+202E など)である。
 * 改行(`\n`)とタブ(`\t`)は残す。CRLF、CR、行の区切り(U+2028)、段落の区切り(U+2029)は、改行1つにする。
 * 複数行の文に使う。1行の文には `toSingleLine` を使う。
 *
 * @param text 整える文。
 */
export function stripControlCharacters(text: string): string {
  // 改行にする文字は、CI のログを行の終わりで切る `SEQUENCE`(`gh-review-pull-requests.ts`)と揃える。
  return text
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    .replace(/[^\P{Cc}\n\t]|\p{Cf}/gu, "");
}

// `stripControlCharacters` が除かない、見えない文字。
// 描画では何も見えないまま、隠した文を運べる。
// - `Default_Ignorable_Code_Point`: タグ文字(割り当てのない範囲も含む)、クメール語の固有母音、ハングルの埋め字など
// - `Variation_Selector`: 異体字選択子。モンゴル語のものも含む
// - U+2800: 点字の空白。上の2つには入らない
// 結合文字を文字クラスに入れると、lint が誤読を警告するので、U+034F は選択肢として書く。
const ALSO_INVISIBLE =
  /[\p{Default_Ignorable_Code_Point}\p{Variation_Selector}\u2800]|\u034F/gu;

// Markdown で、描画されないまま文を隠せる HTML。どれも、閉じていなければ末尾までを隠す。
// - コメント: `<!-- -->`。`<!-->` と `<!--->` も、閉じたコメントである
// - 処理命令: `<? ?>`
// - CDATA: `<![CDATA[ ]]>`
// - 宣言: `<!` に英字が続くもの。`>` までである
// どの選択肢も、開きが合えば、必ず末尾までに終わる。失敗して戻らないので、長さに比例する時間で終わる。
// 末尾まで閉じずに終わった選択肢だけが、空の捕捉 `($)` を持つ。末尾まで除いたかは、これで見分ける。
const HIDDEN_HTML =
  /<!--(?:-?>|[\s\S]*?(?:-->|($)))|<\?[\s\S]*?(?:\?>|($))|<!\[CDATA\[[\s\S]*?(?:\]\]>|($))|<![A-Za-z][^>]*(?:>|($))/g;

/**
 * 信頼しない文を、区切りの外に書ける、1行の短い文にする。
 *
 * 改行と、制御文字と、見えない書式の文字は、`?` にする。長ければ、末尾を `…` にして切る。
 * ファイルのパスのように、区切りの外の1行に書く、リポジトリ由来の文に使う。
 *
 * @param text 1行にする文。
 * @param max 残す長さの上限(コードポイントの数)。
 */
export function toSingleLine(text: string, max: number): string {
  const line = text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");
  const cut = truncateText(line, max, "start");
  return cut.truncated ? `${cut.text}…` : cut.text;
}

/**
 * 信頼しない文を、中身が閉じられない区切りで囲む。
 *
 * 区切りの名前の後ろに、推測できない値(nonce)を付ける。nonce がどれかの文の中に現れるときは、別の値で作り直す。
 * 中身が、区切りを閉じる行を書いて外へ出て、ファクトリーの指示を装えないようにするため。
 *
 * @param parts 囲む文。並べた順に、区切りを空の行でつないで返す。`note` があれば、その区切りの直前に、空の行を挟んで置く。
 * @param nextNonce 呼ぶたびに違う値を返す関数。ID の生成の ports から作る。
 * @returns 囲んだ文と、使った nonce。文がなければ、空の文。
 */
export function fenceUntrusted(
  parts: readonly UntrustedPart[],
  nextNonce: () => string,
): { readonly text: string; readonly nonce: string } {
  let nonce = nextNonce();
  while (parts.some((part) => part.text.includes(nonce))) nonce = nextNonce();
  const text = parts
    .map(({ label, text: body, note }) =>
      [
        ...(note === undefined ? [] : [note]),
        [`<${label}-${nonce}>`, body, `</${label}-${nonce}>`].join("\n"),
      ].join("\n\n"),
    )
    .join("\n\n");
  return { text, nonce };
}

/**
 * 信頼しない文から、描画で見えない文字を除く。
 *
 * `stripControlCharacters` が除く文字に加えて、描画で無視される文字(`Default_Ignorable_Code_Point`)、異体字選択子、点字の空白である。
 * 描画で無視される文字には、割り当てのないタグ文字、結合書記素ジョイナー(U+034F)、ハングルの埋め字、クメール語の固有母音を含む。
 * 異体字選択子と書式の文字には、絵文字の見た目を決める文字(U+FE0F、U+200D)も含まれる。除くと、絵文字は文字の見た目になるか、別々の絵文字に分かれる。
 * 隠した文を運べないことを、見た目の保持より優先する。
 * 改行(`\n`)とタブ(`\t`)は残す。CRLF、CR、行の区切り(U+2028)、段落の区切り(U+2029)は、改行1つにする。
 *
 * @param text 整える文。
 */
export function stripInvisibleCharacters(text: string): string {
  return stripControlCharacters(text).replace(ALSO_INVISIBLE, "");
}

/**
 * Markdown の文から、描画されない HTML を除く。
 *
 * 除くのは、コメント(`<!-- -->`)、処理命令(`<? ?>`)、宣言(`<!DOCTYPE >` など)、CDATA(`<![CDATA[ ]]>`)である。
 * GitHub は、どれも描画しないので、読む人には見えない。見えないまま、エージェントにだけ渡る文を作れてしまう。
 * 閉じていないものは、末尾まで除く。描画でも、その先は見えないため。
 * 末尾まで除いたかは、`cutToEnd` で返す。呼び出し側が、文が途中で終わったことを、読む人に見える形で伝えるため。
 * コードの中のものも除く。コードの中では見える文が減りうるが、隠れた文を残さないほうを選ぶ。
 * 1回だけ除く。除いた後に、残った文がその形に見えても、それは読む人が見た文である。
 *
 * @param text Markdown の文。
 * @returns 除いた後の文と、閉じていない構文のために、末尾まで除いたか。
 */
export function stripHiddenHtml(text: string): {
  readonly text: string;
  readonly cutToEnd: boolean;
} {
  let kept = "";
  let from = 0;
  let cutToEnd = false;
  for (const match of text.matchAll(HIDDEN_HTML)) {
    kept += text.slice(from, match.index);
    from = match.index + match[0].length;
    if (match.slice(1).some((group) => group !== undefined)) cutToEnd = true;
  }
  return { text: kept + text.slice(from), cutToEnd };
}

/**
 * 信頼しない Markdown の文を、区切りやコードの中に入れる前に整える。
 *
 * 見えない文字と、描画されない HTML を除いてから、長ければ先頭を残して切る。
 * 描画されない HTML も除くのは、画面では見えず、エージェントにだけ渡る文を、運べないようにするためである。
 *
 * @param text 整える文。
 * @param max 残す長さの上限(コードポイントの数)。
 * @returns 整えた文。`truncated` は長さのために切ったか。`cutToEnd` は、閉じていない HTML の構文のために、末尾まで除いたか。
 */
export function cleanUntrustedText(
  text: string,
  max: number,
): {
  readonly text: string;
  readonly truncated: boolean;
  readonly cutToEnd: boolean;
} {
  const visible = stripHiddenHtml(stripInvisibleCharacters(text));
  return {
    ...truncateText(visible.text, max, "start"),
    cutToEnd: visible.cutToEnd,
  };
}
