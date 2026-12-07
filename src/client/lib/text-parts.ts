/**
 * 文の1片。`code` が真の片は、名前として、コードの字体で出す。
 *
 * `tight` が真の片は、全角のかっこ。名前の片の隣で、かっこの字の空きを詰めて出す。
 * `breakBefore` が真の名前の片は、前で改行してよい。
 * `nowrap` が真の片は、途中で改行しない。
 */
export type TextPart = {
  readonly text: string;
  readonly code: boolean;
  readonly tight?: boolean;
  readonly breakBefore?: boolean;
  readonly nowrap?: boolean;
};

/** ただの文の片。 */
export function plain(text: string): TextPart {
  return { text, code: false };
}

/** 名前の片に接する全角のかっこ。字の空きで、名前との間が開いて見えないよう、詰める印を付ける。 */
export function tight(text: string): TextPart {
  return { text, code: false, tight: true };
}

/**
 * 文の中で、画面の操作の名前を「」で囲んだ片。途中で改行しない。
 *
 * 狭い幅で、操作の名前が行をまたぐと、押すものの名前として読めないため。名前は短いので、1行に収まる。
 */
export function quotedLabel(text: string): TextPart {
  return { text: `「${text}」`, code: false, nowrap: true };
}

/** 名前の片。コードの字体で出す。 */
export function code(text: string): TextPart {
  return { text, code: true };
}

/**
 * 前で改行してよい名前の片。コードの字体で出す。
 *
 * 前の文と名前の間の空白では、ふつう改行しない(docs/ui/principles.md の「日本語の改行」)。
 * 前の名前と、この名前がつながって1行に収まらないとき、名前を途中で折らずに、この名前を次の行へ送るために使う。
 */
export function codeAfterBreak(text: string): TextPart {
  return { text, code: true, breakBefore: true };
}

/**
 * 文の片の並びを、React の key や置き換えの鍵にする文字にする。
 *
 * @param parts 文の片の並び。
 * @returns 片の文字を、文に現れない区切りでつないだもの。
 */
export function partsKey(parts: readonly TextPart[]): string {
  return parts.map((part) => part.text).join("\u0000");
}
