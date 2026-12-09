/**
 * 信頼しない文の1つ。`label` は区切りの名前で、英小文字とハイフンだけで書く。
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
  const kept = keep === "start" ? points.slice(0, max) : points.slice(-max);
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
  return text
    .replace(/\r\n?|[\u2028\u2029]/g, "\n")
    .replace(/[^\P{Cc}\n\t]|\p{Cf}/gu, "");
}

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
