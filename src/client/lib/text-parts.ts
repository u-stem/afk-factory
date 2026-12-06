/**
 * 文の1片。`code` が真の片は、名前として、コードの字体で出す。
 *
 * `tight` が真の片は、全角のかっこ。名前の片の隣で、かっこの字の空きを詰めて出す。
 */
export type TextPart = {
  readonly text: string;
  readonly code: boolean;
  readonly tight?: boolean;
};

/**
 * バッククォートで囲んだ部分を、名前の片にして、文を片に分ける。
 *
 * 囲みは閉じているものとして読む。バッククォートの数は偶数にする。
 *
 * @param text 文。名前の部分はバッククォートで囲む。
 * @returns 文の片。空の片は含めない。
 */
export function splitCodeSpans(text: string): readonly TextPart[] {
  return text
    .split("`")
    .map((piece, index): TextPart => ({ text: piece, code: index % 2 === 1 }))
    .filter((part) => part.text !== "");
}
