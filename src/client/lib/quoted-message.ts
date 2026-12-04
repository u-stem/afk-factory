/**
 * 名前を括弧に入れた文(`「<quoted>」<after>`)。
 *
 * 名前と後ろの文を分けて持つ。トーストが、長い名前だけを切り、後ろの文(何をしたか)を残せるようにするため。
 */
export type QuotedMessage = {
  readonly quoted: string;
  readonly after: string;
};

// 文字を、目に見える1文字(書記素)ごとに分ける。絵文字の組み合わせを、途中で切らないため。
const SEGMENTER = new Intl.Segmenter("ja", { granularity: "grapheme" });

function graphemesOf(text: string): string[] {
  return Array.from(SEGMENTER.segment(text), ({ segment }) => segment);
}

/**
 * 文の全文を書く(`「<quoted>」<after>`)。
 *
 * @param message 名前と後ろの文。
 * @returns 書いた文。
 */
export function quotedText(message: QuotedMessage): string {
  return `「${message.quoted}」${message.after}`;
}

/**
 * 目に見える文字(書記素)の数を数える。
 *
 * @param text 数える文字列。
 * @returns 文字の数。絵文字の組み合わせは1文字と数える。
 */
export function graphemeCount(text: string): number {
  return graphemesOf(text).length;
}

/**
 * 名前を先頭から `keep` 文字だけ残して切った文を書く(`「注文の…」を中止しました`)。
 *
 * 省略記号のすぐ後に閉じ括弧を続ける。後ろの文は切らない。
 *
 * @param message 名前と後ろの文。
 * @param keep 名前から残す文字(書記素)の数。名前の文字数以上なら、切らずに全文を書く。
 * @returns 書いた文。
 */
export function shortenedQuotedText(
  message: QuotedMessage,
  keep: number,
): string {
  const graphemes = graphemesOf(message.quoted);
  if (keep >= graphemes.length) return quotedText(message);
  return `「${graphemes.slice(0, keep).join("")}…」${message.after}`;
}

/**
 * `fits` が成り立つ一番大きな数を、0 から `max` の中で二分探索で探す。
 *
 * `fits` は、ある数で成り立てば、それより小さい数でも成り立つこと。
 *
 * @param max 探す範囲の上限。
 * @param fits 数が収まるか。
 * @returns 収まる一番大きな数。どれも収まらなければ 0。
 */
export function longestFit(
  max: number,
  fits: (count: number) => boolean,
): number {
  let low = 0;
  let high = max;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}
