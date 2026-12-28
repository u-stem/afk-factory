/**
 * 周期の回で、読み直すか。
 *
 * @param hidden タブが隠れているか。
 * @param whileHidden 隠れている間も読み直すか(通知を出すとき)。
 * @returns 読み直すなら true。
 */
export function shouldReloadOnTick(
  hidden: boolean,
  whileHidden: boolean,
): boolean {
  return !hidden || whileHidden;
}

/**
 * タブの見え方が変わったときに、読み直すか。
 *
 * 見える状態に戻ったときは、周期で読み直していなくても読み直す。
 * 画面の外(MCP や CLI)で足されたタスクを、タブに戻ったときに出すため。
 * 隠れたときは、周期で読み直していて、隠れている間も読み直す設定のときだけ読み直す。
 *
 * @param hidden 変わった後に、タブが隠れているか。
 * @param polling 周期で読み直している最中か。
 * @param whileHidden 隠れている間も読み直すか。
 * @returns 読み直すなら true。
 */
export function shouldReloadOnVisibilityChange(
  hidden: boolean,
  polling: boolean,
  whileHidden: boolean,
): boolean {
  if (!hidden) return true;
  return polling && whileHidden;
}
