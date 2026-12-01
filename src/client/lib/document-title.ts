/** タブのタイトルの末尾に付けるアプリの名前。index.html の `<title>` と同じにする。 */
export const APP_NAME = "AFK Factory";

/**
 * タブのタイトルを組み立てる。
 *
 * @param pageTitle 画面の名前。ホームのように画面名を出さないときは省く。
 * @returns 「<画面名> - AFK Factory」。画面名がなければ「AFK Factory」。
 */
export function formatDocumentTitle(pageTitle?: string): string {
  return pageTitle === undefined ? APP_NAME : `${pageTitle} - ${APP_NAME}`;
}
