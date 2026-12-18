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

// インラインのコードの範囲(1つか2つのバッククォートで囲んだ部分)か、文字としての改行の綴り(`\n`、`\r\n`)。
// 3つ以上のバッククォートは、範囲とみなさない。本物の改行がない文に、コードの囲みの本体はないので、中の綴りは改行にする。
// 直前が `\` の綴りは、`\\n` の一部なので、拾わない。
const CODE_SPAN_OR_ESCAPED_BREAK =
  /(?<!`)(`{1,2})(?!`)[\s\S]*?(?<!`)\1(?!`)|(?<!\\)(?:\\r\\n|\\n)/g;

/**
 * 文字としての改行の綴り(バックスラッシュと `n`)を、本物の改行にする。
 *
 * エージェントが、構造化した答えの文字列を二重にエスケープすると、段落の区切りが、`\n\n` の2文字として画面と GitHub に出る。
 * 本物の改行が1つでもある文は、改行の入れ方を分かって書いているので、直さない。
 * インラインのコードの範囲(1つか2つのバッククォートの中)の綴りは、コードの内容なので、残す。
 * 3つ以上のバッククォートの囲みの中は、残さない。本物の改行がなければ、囲みとして描かれないためである。
 * 段落を持つ欄(概要と指摘の本文)だけに使う。1行の欄(`oneLine`)は、改行を空白にするので、使わない。
 *
 * @param text エージェントが書いた文。
 * @returns 綴りを改行にした文。直す条件に合わなければ、そのまま返す。
 */
export function unescapeLineBreaks(text: string): string {
  if (!text.includes("\\") || /[\r\n]/.test(text)) return text;
  return text.replaceAll(CODE_SPAN_OR_ESCAPED_BREAK, (match) =>
    match.startsWith("`") ? match : "\n",
  );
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
 * 上限を超えた欄。`limit` は、その欄の上限(長さはコードポイント、件数は件)。
 * 並びの1件が長さの上限を超えたときは、`position` に、空でない行の中の何件目か(1から)を書く。
 *
 * 要件と設計が、切らずに受け取らない欄を、頼み直す文で伝えるために使う。`Field` は、文書ごとの欄の名前である。
 */
export type ExceededField<Field extends string> = {
  readonly field: Field;
  readonly limit: number;
  readonly position?: number;
};

/**
 * 並びの空でない行を、上限と照らす。切らずに、超えた行と、超えた件数を、`exceeded` に足す。
 *
 * 行は、1行にそろえる。空の行は落とす。上限を超えた行も、残す(受け取らないかは、呼ぶ側が `exceeded` で決める)。
 *
 * @param items 行の並び。
 * @param limits `count` は件数の上限、`max` は1行の長さの上限(コードポイントの数)。
 * @param fields 並びの欄の名前(`list`)と、並びの1件の欄の名前(`item`)。
 * @param exceeded 超えた欄を足す先。
 * @returns 空の行を落とした行の並び。
 */
export function checkLines<Field extends string>(
  items: readonly string[],
  limits: { readonly count: number; readonly max: number },
  fields: { readonly list: Field; readonly item: Field },
  exceeded: ExceededField<Field>[],
): string[] {
  const kept: string[] = [];
  for (const item of items) {
    const tally: Tally = { truncated: false };
    const text = oneLine(item, limits.max, tally);
    if (text === "") continue;
    kept.push(text);
    if (tally.truncated) {
      exceeded.push({
        field: fields.item,
        limit: limits.max,
        position: kept.length,
      });
    }
  }
  if (kept.length > limits.count) {
    exceeded.push({ field: fields.list, limit: limits.count });
  }
  return kept;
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
