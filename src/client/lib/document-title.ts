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

/** 離席中の幕が出ている間の、タブのタイトル。 */
export const AWAY_DOCUMENT_TITLE = formatDocumentTitle("離席中");

/**
 * 今のタブのタイトルを決める。離席中は、どの画面でも「離席中」を優先する。
 *
 * 幕の後ろの画面が移っても、タブの名前で離席中と分かるようにするため。戻ったら、今の画面の名前に戻る。
 *
 * @param pageTitle 画面の名前。
 * @param away 離席中の幕が出ているか。
 */
export function documentTitleOf(pageTitle: string, away: boolean): string {
  return away ? AWAY_DOCUMENT_TITLE : formatDocumentTitle(pageTitle);
}
