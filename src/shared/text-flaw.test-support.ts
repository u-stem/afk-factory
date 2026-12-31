// 部品をつないで作る文が、つなぎ方で崩れていないかを調べる。状態の組み合わせを全部試すテストが使う。

// 崩れごとの、名前と、当たる形。
const FLAWS: readonly (readonly [string, RegExp])[] = [
  ["an empty text", /^$/],
  ["a space at an end", /^\s|\s$/],
  // つなぐ部品の、先頭が空だったとき。
  ["a mark without a sentence before it", /^[。、]/],
  ["a value that was not turned into words", /undefined|null|NaN|\[object/],
  // 状態や理由の名前(`rate_limited` など)。
  ["an internal name", /[a-z]+_[a-z]+/],
  ["doubled punctuation", /[。、]{2}|。）/],
];

/**
 * 文の崩れを1つ答える。
 *
 * 正しい文かどうかまでは見ない。文の中身は、例を書くテストが確かめる。
 *
 * @param text 調べる文。
 * @returns 崩れの名前と文。崩れていなければ undefined。
 */
export function flawOf(text: string): string | undefined {
  const found = FLAWS.find(([, shape]) => shape.test(text))?.[0];
  if (found !== undefined) return `${found}: ${text}`;
  const sentences = text.split("。").filter((sentence) => sentence !== "");
  return new Set(sentences).size === sentences.length
    ? undefined
    : `the same sentence twice: ${text}`;
}
