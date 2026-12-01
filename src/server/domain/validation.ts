/**
 * 値が決まりに合わない理由。
 *
 * `field` は入力の項目の名前で、受け入れ条件の行は `acceptanceCriteria.2` のように、
 * 0 から数えた位置を含める。API の 400 の本文に、そのまま載る。
 */
export type FieldError =
  | { readonly field: string; readonly code: "required" }
  | { readonly field: string; readonly code: "too_long"; readonly max: number }
  | { readonly field: string; readonly code: "too_few"; readonly min: number }
  | { readonly field: string; readonly code: "too_many"; readonly max: number }
  | { readonly field: string; readonly code: "invalid_value" };

/** 生成や読み戻しの結果。失敗したときは、例外を投げずに理由をすべて並べる。 */
export type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly FieldError[] };

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * 見た目の1文字（書記素）で数えた長さを返す。
 *
 * 結合した絵文字や、結合文字で作った文字も1文字と数える。
 * `String.prototype.length` は UTF-16 の単位で数えるので使わない。
 *
 * @param text 数える文字列。空文字なら 0 を返す。
 * @returns 書記素の数。
 */
export function countGraphemes(text: string): number {
  let length = 0;
  for (const _segment of graphemes.segment(text)) length += 1;
  return length;
}
