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
