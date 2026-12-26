/** 追加のダイアログに付けた画像の枚数を、タブごとに残す sessionStorage のキー。 */
export const IMAGE_COUNT_KEY = "work-item-draft-image-count";

/** 枚数を残す入れ物のうち、このファイルが使う口。`sessionStorage` が満たす。 */
type CountStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * 読み込み直す前に付けていた、画像の枚数を読む。
 *
 * 画像そのものは、大きくて残せないので、ページを読み込み直すと消える。消えたことを伝えるために、枚数だけを残す。
 *
 * @param storage 枚数を残す入れ物。使えなければ null。
 * @returns 枚数。残っていないか、読めなければ 0。
 */
export function readImageCount(storage: CountStorage | null): number {
  try {
    const saved = storage?.getItem(IMAGE_COUNT_KEY) ?? "";
    return /^[1-9]\d?$/.test(saved) ? Number(saved) : 0;
  } catch {
    return 0;
  }
}

/**
 * 付けている画像の枚数を残す。残せなくても、投げない。
 *
 * @param storage 枚数を残す入れ物。使えなければ null。
 * @param count 枚数。0 なら、残した枚数を消す。
 */
export function writeImageCount(
  storage: CountStorage | null,
  count: number,
): void {
  try {
    if (count === 0) storage?.removeItem(IMAGE_COUNT_KEY);
    else storage?.setItem(IMAGE_COUNT_KEY, String(count));
  } catch {
    // 残せなくても、画像は付けられる。読み込み直したときに、消えたと伝えられないだけである。
  }
}
