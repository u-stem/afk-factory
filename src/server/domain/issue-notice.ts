import { AUTO_REPLY_MARKER } from "@/server/domain/github-comment";

/**
 * Issue を作業項目にしたことを、Issue に知らせるコメントの全文。
 *
 * 1行目は、ファクトリーの書いたコメントの印(`AUTO_REPLY_MARKER`)にする。PR への返信と同じ決まりで、
 * ファクトリー自身のコメントが、依頼として読み戻されないようにするため。
 * 作業項目の番号に `#` を付けない。GitHub が、同じリポジトリの Issue か PR への参照にしてしまうため。
 * この Mac の場所(URL やホスト名)は書かない。Issue を読む人に、見せる必要がないため。
 *
 * @param workItemNumber 画面に出る、作業項目の通し番号。
 */
export function addedNoticeText(workItemNumber: number): string {
  return [
    AUTO_REPLY_MARKER,
    `afk-factory が、この Issue を作業項目 ${workItemNumber} として足しました。`,
    "足した後に Issue を直しても、作業項目には反映しません。",
  ].join("\n");
}
