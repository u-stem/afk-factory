/**
 * 作業項目の番号を、画面に出す形にする。
 *
 * @param number 作業項目の通し番号。
 * @returns `#` を付けた表記。例: `#12`。
 */
export function formatWorkItemNumber(number: number): string {
  return `#${number}`;
}
