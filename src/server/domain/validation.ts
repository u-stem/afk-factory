/**
 * 値が決まりに合わない理由。
 *
 * `field` は入力の項目の名前。API の 400 の本文に、そのまま載る。
 */
export type FieldError =
  | { readonly field: string; readonly code: "required" }
  | { readonly field: string; readonly code: "too_long"; readonly max: number }
  | { readonly field: string; readonly code: "invalid_value" }
  /** 今の状態では変えられない値を、変えようとしたこと。 */
  | { readonly field: string; readonly code: "locked" }
  | {
      readonly field: string;
      readonly code: "out_of_range";
      /** 許す最小値。この値も許す。 */
      readonly min: number;
      /** 許す最大値。この値も許す。 */
      readonly max: number;
      /** true なら整数だけを許す。 */
      readonly integer: boolean;
    };

/**
 * 生成や読み戻しの結果。失敗したときは、例外を投げずに理由をすべて並べる。
 *
 * 理由の型は `E` で、既定は `FieldError`。プロダクトとリポジトリは、自分のエラーの型を渡す。
 */
export type Result<T, E = FieldError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly E[] };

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
