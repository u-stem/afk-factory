import { AUTO_REPLY_MARKER } from "@/server/domain/github-comment";
import {
  ISSUE_SETTLE_WINDOW_MS,
  type IssueDeclineReason,
} from "@/server/domain/issue-intake";
import {
  DESCRIPTION_MAX_LENGTH,
  TITLE_MAX_LENGTH,
} from "@/server/domain/work-item";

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

const SETTLE_MINUTES = ISSUE_SETTLE_WINDOW_MS / 60_000;

// 断ったことを書く行。理由の行と、やり直し方の行が続く。
const NOT_ADDED =
  "afk-factory は、この Issue を作業項目として足しませんでした。";

// ラベルを付け直す書き方。ラベルを付けた時刻が新しくなったときだけ、確かめ直すため(`shouldJudgeIssue`)。
const RELABEL = "ラベルをいったん外して、付け直してください。";

/**
 * Issue を作業項目にしなかった理由を、ラベルを付けた本人に知らせるコメントの全文。
 *
 * 知らせる理由は、ラベルを付けた本人が、直して付け直せるものだけである。
 * `labeled_by_other` と `label_missing` には、文を持たない。ほかの人が付けたラベルに、ファクトリーは答えない。
 * 理由に Issue の文は、写さない。決まった文だけを書く。書式は、足したことの知らせ(`addedNoticeText`)と同じ。
 *
 * @param reason 断った理由。
 * @returns コメントの全文。知らせない理由なら undefined。
 */
export function declineNoticeText(
  reason: IssueDeclineReason,
): string | undefined {
  const lines = declineLines(reason);
  return lines === undefined
    ? undefined
    : [AUTO_REPLY_MARKER, NOT_ADDED, ...lines].join("\n");
}

// 理由の行と、やり直し方の行。知らせない理由には undefined。
function declineLines(
  reason: IssueDeclineReason,
): readonly [string, string] | undefined {
  switch (reason) {
    case "edited_by_other":
      return [
        "ラベルを付けた後に、ほかの人が、本文を変えたためです。",
        `変わった内容を読んで、足してよければ、${RELABEL}`,
      ];
    case "retitled_by_other":
      return [
        "ラベルを付けた後に、ほかの人が、タイトルを変えたためです。",
        `変わった内容を読んで、足してよければ、${RELABEL}`,
      ];
    case "edited_just_before":
      return [
        `ラベルを付ける直前の${SETTLE_MINUTES}分に、ほかの人が、本文を変えたためです。`,
        `少し時間を置き、Issue を開き直して内容を読んでから、${RELABEL}`,
      ];
    case "retitled_just_before":
      return [
        `ラベルを付ける直前の${SETTLE_MINUTES}分に、ほかの人が、タイトルを変えたためです。`,
        `少し時間を置き、Issue を開き直して内容を読んでから、${RELABEL}`,
      ];
    case "unverifiable":
      return [
        "確かめに要る情報を、読み切れなかったためです。",
        `時間を置いてから、${RELABEL}`,
      ];
    case "title_empty":
      return [
        "見えない文字を除くと、タイトルが空になるためです。",
        `タイトルを直してから、${RELABEL}`,
      ];
    case "title_too_long":
      return [
        `タイトルが、${TITLE_MAX_LENGTH} 文字の上限を超えているためです。`,
        `タイトルを短くしてから、${RELABEL}`,
      ];
    case "body_too_long":
      return [
        `本文が、${DESCRIPTION_MAX_LENGTH} 文字の上限を超えているためです。`,
        `本文を短くしてから、${RELABEL}`,
      ];
    case "labeled_by_other":
    case "label_missing":
      return undefined;
  }
}
