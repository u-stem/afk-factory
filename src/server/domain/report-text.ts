import {
  stripControlCharacters,
  truncateText,
} from "@/server/domain/untrusted-text";

// 調査報告(`investigation.ts`)とレビュー報告(`pull-request-review.ts`)が、エージェントの書いた欄を上限に収めるための道具。

/** 文字(コードポイント)の数を数える。 */
export const sizeOfText = (text: string): number => Array.from(text).length;

/** 欄を整える間に、省いたものがあったかを覚える。 */
export type Tally = { truncated: boolean };

/**
 * 制御文字と見えない書式の文字を除き、前後の空白を除き、決まった長さに切る。切ったら、省いたことを覚える。
 *
 * 除くのは、エージェントが書いた文に、端末を操る文字や、並びを偽る向きの文字が混じっていても、画面と端末に届かないため。
 * 改行とタブは残す。1行の欄は、`oneLine` が、改行とタブを先に空白にする。
 *
 * @param text エージェントが書いた文。
 * @param max 残す長さの上限(コードポイントの数)。
 * @param tally 省いたことを書く先。
 */
export function clip(text: string, max: number, tally: Tally): string {
  const cut = truncateText(stripControlCharacters(text).trim(), max, "start");
  if (cut.truncated) tally.truncated = true;
  return cut.text;
}

/**
 * 1行の欄にする。改行と、続く空白は、空白1つにする。
 *
 * @param text エージェントが書いた文。
 * @param max 残す長さの上限(コードポイントの数)。
 * @param tally 省いたことを書く先。
 */
export function oneLine(text: string, max: number, tally: Tally): string {
  return clip(text.replaceAll(/\s+/g, " "), max, tally);
}

/**
 * 並びを、件数の上限まで残す。上限を超えた件は落とし、省いたことを覚える。
 *
 * @param items 並び。
 * @param count 残す件数の上限。
 * @param tally 省いたことを書く先。
 */
export function capCount<T>(
  items: readonly T[],
  count: number,
  tally: Tally,
): T[] {
  if (items.length > count) tally.truncated = true;
  return items.slice(0, count);
}

// 文末の「。」と、その後ろの空白だけを除く。文の途中の「。」と、ASCII の「.」には触れない。
// 「.」を除くと、`foo.ts.` のようなパスや、英語の文を傷つけるため。
function withoutFullStop(text: string): string {
  return text.replace(/(?:。\s*)+$/u, "");
}

/**
 * 空でない行だけを、件数の上限まで残す。
 *
 * `statements` なら、文末の「。」を除く(言い切りの形にそろえる)。除いて空になった行は落とす。「。」を除いたことは、省いたと数えない。
 *
 * @param items 行の並び。
 * @param count 残す件数の上限。
 * @param max 1行の長さの上限(コードポイントの数)。
 * @param tally 省いたことを書く先。
 * @param statements 言い切りの形にそろえるか。
 */
export function lines(
  items: readonly string[],
  count: number,
  max: number,
  tally: Tally,
  statements = false,
): string[] {
  return capCount(
    items
      .map((item) => oneLine(item, max, tally))
      .map((item) => (statements ? withoutFullStop(item) : item))
      .filter((item) => item !== ""),
    count,
    tally,
  );
}

/**
 * 並びを、先頭から、合計の残りに収まる件数だけ残す。収まらなくなった件から後ろは、まるごと落とす。
 *
 * @param items 並び。
 * @param room 合計の残り。残した件の大きさだけ減らす。
 * @param sizeOf 1件の大きさ。
 * @param tally 省いたことを書く先。
 */
export function fit<T>(
  items: readonly T[],
  room: { left: number },
  sizeOf: (item: T) => number,
  tally: Tally,
): T[] {
  const kept: T[] = [];
  for (const item of items) {
    const size = sizeOf(item);
    if (size > room.left) {
      tally.truncated = true;
      break;
    }
    room.left -= size;
    kept.push(item);
  }
  return kept;
}
