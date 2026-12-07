/**
 * 画面を移る途中か。読み直し(`router.invalidate()`)は、位置を変えないので、含めない。
 *
 * 移り先の読み込みを待つ間、ルーターは前の画面を出したまま、移り先の位置(`location`)だけを先に進める。
 * 読み込みが終わると、解決済みの位置(`resolvedLocation`)が追いつく。最初の読み込みが終わるまでは、解決済みの位置がない。
 *
 * @param location ルーターの今の位置の `href`。
 * @param resolvedLocation 描き終えた位置の `href`。最初の読み込みが終わる前は undefined。
 * @returns 移り先を待っているか、最初の読み込みを待っていれば true。
 */
export function isNavigating(
  location: string,
  resolvedLocation: string | undefined,
): boolean {
  return location !== resolvedLocation;
}
