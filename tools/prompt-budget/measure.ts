import type { Sample } from "./sample";

/** 見本の頼みの、区切りの名前に付ける値。測るときに除く。 */
const NONCE = "SAMPLENONCE";

/**
 * 頼みの関数に渡す、区切りの名前に付ける値を作る関数。いつも同じ値を返す。
 */
export const sampleNonce = (): string => NONCE;

// `fenceUntrusted` の区切り。開きのタグが、行に単独であるものだけに当てる。文の中で区切りの名前に触れた所は、指示なので残す。
const FENCE = new RegExp(
  String.raw`(?<=^|\n)<([a-z0-9-]+)-${NONCE}>\n[\s\S]*?\n</\1-${NONCE}>(?=\n|$)`,
  "g",
);

// コードポイントの数。`Array.from(text).length` と同じ値である。
// 測る文は合わせて1億文字を超えるので、1文字ずつの配列を作らずに数える。作ると、負荷が高いときに、上限のテストが時間切れになる。
function codePointsOf(text: string): number {
  let count = 0;
  for (let index = 0; index < text.length; index += 1) {
    // 組になったサロゲートは、2つの単位で1つと数える。
    if ((text.codePointAt(index) ?? 0) > 0xffff) index += 1;
    count += 1;
  }
  return count;
}

/**
 * 頼みの文のうち、ファクトリーが書いた分の文字数を数える。
 *
 * 区切りの中身と、区切りの名前に付けた値と、区切りの外に出た見本の値を除く。区切りのタグは、残して数える。
 * 数えるのは、コードポイントである。
 *
 * @param text 見本から作った頼みの文。
 * @param sample 文を作った見本。
 */
export function factoryLength(text: string, sample: Sample): number {
  const written = text
    .replace(FENCE, (_fence, label: string) => `<${label}>\n</${label}>`)
    .replaceAll(NONCE, "")
    .replaceAll(sample.word, "")
    .replaceAll(String(sample.number), "")
    // 頼みの関数が、並びの1件を足して書いた数。
    .replaceAll(String(sample.number + 1), "")
    .replaceAll(sample.date.toISOString(), "");
  return codePointsOf(written);
}

/**
 * ファクトリーが書いた分が最も長くなる候補を選ぶ。
 *
 * @param sample 候補を作った見本。
 * @param candidates 候補。1つ以上。
 * @param render 候補から、頼みの文を作る関数。
 * @returns 最も長い候補。同じ長さなら、先のもの。
 */
export function longestOf<T>(
  sample: Sample,
  candidates: readonly T[],
  render: (candidate: T) => string,
): T {
  let longest: { readonly candidate: T; readonly length: number } | undefined;
  for (const candidate of candidates) {
    const length = factoryLength(render(candidate), sample);
    if (longest === undefined || length > longest.length) {
      longest = { candidate, length };
    }
  }
  if (longest === undefined) {
    throw new Error("there is no candidate to measure");
  }
  return longest.candidate;
}
