/** タブのタイトルの末尾に付けるアプリの名前。index.html の `<title>` と同じにする。 */
export const APP_NAME = "AFK Factory";

/**
 * タブのタイトルを組み立てる。
 *
 * @param pageTitle 画面の名前。
 * @returns 「<画面名> - AFK Factory」。
 */
export function formatDocumentTitle(pageTitle: string): string {
  return `${pageTitle} - ${APP_NAME}`;
}
