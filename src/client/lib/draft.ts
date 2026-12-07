import type { z } from "zod";

/** 保存を読んだ結果。保存が使えないことと、下書きがないことを分ける。 */
export type DraftRead<T> =
  | { readonly kind: "draft"; readonly values: T }
  | { readonly kind: "none" }
  | { readonly kind: "unavailable" };

/**
 * localStorage に保存した JSON を読み、形を確かめる。
 *
 * @param saved localStorage から読んだ値。保存がなければ null。
 * @param schema 形の定義。
 * @returns 読めた値。保存がないか、JSON でないか、形が合わなければ undefined。
 */
export function parseStored<T>(
  saved: string | null,
  schema: z.ZodType<T>,
): T | undefined {
  if (saved === null) return undefined;
  let json: unknown;
  try {
    json = JSON.parse(saved);
  } catch {
    return undefined;
  }
  const result = schema.safeParse(json);
  return result.success ? result.data : undefined;
}

/**
 * 消した項目を戻すときに、書き戻す下書きを返す。
 *
 * 消してから戻すまでの間に、同じ項目の下書きができていれば、そちらを残す。
 *
 * @param taken 消したときに取り出した下書き。なければ null。
 * @param current 今、保存してある下書き。なければ null。
 * @returns 書き戻す文字列。書き戻さないなら null。
 */
export function draftToReturn(
  taken: string | null,
  current: string | null,
): string | null {
  return current === null ? taken : null;
}

/**
 * 同じ頭を持つキーのうち、残すキーのほかを返す。もう使わない下書きを消すのに使う。
 *
 * @param keys localStorage のキーの並び。
 * @param prefix 対象のキーの頭。
 * @param keep 残すキー。
 * @returns 消すキー。
 */
export function otherDraftKeys(
  keys: readonly string[],
  prefix: string,
  keep: string,
): string[] {
  return keys.filter((key) => key.startsWith(prefix) && key !== keep);
}
