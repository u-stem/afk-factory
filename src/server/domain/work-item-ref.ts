// 番号の前に付ける文字。番号は、すべてのプロダクトで1つの通し番号なので、プロダクトごとには分けない。
const WORK_ITEM_KEY = "AFK";

const WORK_ITEM_REF = new RegExp(`^(?:#|${WORK_ITEM_KEY}-)?(\\d+)$`, "i");

/**
 * 作業項目の番号を、人に見せる形にする。
 *
 * `#` は付けない。GitHub の Issue と PR の番号と、見分けられなくなるため。
 * 画面と `afkctl` は、`shared/work-item-ref.ts` に同じものを持つ。server は shared を import できないため。揃っていることは、`src/work-item-ref-parity.small.test.ts` が確かめる。
 *
 * @param number 作業項目の通し番号。
 * @returns `AFK-12` の形の表記。
 */
export function workItemRef(number: number): string {
  return `${WORK_ITEM_KEY}-${number}`;
}

/**
 * 打った語を、作業項目の番号として読む。`12`、`#12`、`AFK-12` のどれも受け、大文字と小文字は区別しない。
 *
 * @param text 打った語。前後の空白は除いておく。
 * @returns 番号の数字。番号の形でなければ undefined。
 */
export function workItemDigits(text: string): string | undefined {
  return WORK_ITEM_REF.exec(text)?.[1];
}
