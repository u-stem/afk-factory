import { APP_NAME } from "@/server/domain/app-name";
import { FACTORY_POST_MARKER } from "@/server/domain/github-comment";
import {
  ISSUE_SETTLE_WINDOW_MS,
  type IssueDeclineReason,
} from "@/server/domain/issue-intake";
import {
  DESCRIPTION_MAX_LENGTH,
  TITLE_MAX_LENGTH,
} from "@/server/domain/work-item";
import { workItemRef } from "@/server/domain/work-item-ref";

/**
 * Issue をタスクにしたことを、Issue に知らせるコメントの全文。
 *
 * 1行目は、ファクトリーの書いたコメントの印(`FACTORY_POST_MARKER`)にする。PR への返信と同じ決まりで、
 * ファクトリー自身のコメントが、依頼として読み戻されないようにするため。
 * この Mac の場所(URL やホスト名)は書かない。Issue を読む人に、見せる必要がないため。
 * 足した後の編集とコメントは、ファクトリーの利用者に知らせると書く。直しても無駄だと読まれないため。変わった中身は、タスクに写さないので、自動では反映しないと添える。
 *
 * @param workItemNumber 画面に出る、タスクの通し番号。
 */
export function addedNoticeText(workItemNumber: number): string {
  return [
    FACTORY_POST_MARKER,
    `${APP_NAME} がこの Issue をタスク ${workItemRef(workItemNumber)} として追加しました。`,
    "追加した後に Issue を直すかコメントを書くと、ファクトリーの利用者に知らせます。",
    "タスクには自動では反映しません。",
  ].join("\n");
}

const SETTLE_MINUTES = ISSUE_SETTLE_WINDOW_MS / 60_000;

// 断ったことを書く行。理由の行と、やり直し方の行が続く。
const NOT_ADDED = `${APP_NAME} はこの Issue をタスクとして追加しませんでした。`;

// ラベルを付け直す書き方。ラベルを付けた時刻が新しくなったときだけ、確かめ直すため(`shouldJudgeIssue`)。
const RELABEL = "ラベルをいったん外して付け直してください。";

/**
 * Issue をタスクにしなかった理由を、ラベルを付けた本人に知らせるコメントの全文。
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
    : [FACTORY_POST_MARKER, NOT_ADDED, ...lines].join("\n");
}

// 理由の行と、やり直し方の行。知らせない理由には undefined。
function declineLines(
  reason: IssueDeclineReason,
): readonly [string, string] | undefined {
  switch (reason) {
    case "edited_by_other":
      return [
        "ラベルを付けた後にほかの人が本文を変えたためです。",
        `変わった内容を読んで追加してよければ、${RELABEL}`,
      ];
    case "retitled_by_other":
      return [
        "ラベルを付けた後にほかの人がタイトルを変えたためです。",
        `変わった内容を読んで追加してよければ、${RELABEL}`,
      ];
    case "edited_just_before":
      return [
        `ラベルを付ける直前の${SETTLE_MINUTES}分にほかの人が本文を変えたためです。`,
        `少し時間を置き、Issue を開き直して内容を読んでから、${RELABEL}`,
      ];
    case "retitled_just_before":
      return [
        `ラベルを付ける直前の${SETTLE_MINUTES}分にほかの人がタイトルを変えたためです。`,
        `少し時間を置き、Issue を開き直して内容を読んでから、${RELABEL}`,
      ];
    case "unverifiable":
      return [
        "確認に必要な情報を読み切れなかったためです。",
        `時間を置いてから${RELABEL}`,
      ];
    case "title_empty":
      return [
        "見えない文字を除くと、タイトルが空になるためです。",
        `タイトルを直してから${RELABEL}`,
      ];
    case "title_too_long":
      return [
        `タイトルが${TITLE_MAX_LENGTH}文字の上限を超えているためです。`,
        `タイトルを短くしてから${RELABEL}`,
      ];
    case "body_too_long":
      return [
        `本文が${DESCRIPTION_MAX_LENGTH}文字の上限を超えているためです。`,
        `本文を短くしてから${RELABEL}`,
      ];
    case "labeled_by_other":
    case "label_missing":
      return undefined;
  }
}

/**
 * ラベルを付けた出来事が、断った時刻より、どれだけ前までなら、断った理由を知らせるか(ミリ秒)。
 *
 * 古いラベルに、今になって知らせない。ラベルの名前を後から変えられても(`IssueTrust` の `byViewer`)、
 * ずっと前に付けた、本人のラベルを持ち出して、知らせさせられないようにするための、もう1つの歯止めである。
 * 設定にはしない。
 */
export const DECLINE_NOTICE_FRESH_MS = 24 * 60 * 60 * 1000;

/**
 * 断った後に、知らせを書かずに、書き終えたことにするまでの時間(ミリ秒)。足したことの知らせも、同じである。
 *
 * 書けないまま何週間も過ぎた後に、突然書かない。断られ続ける知らせを、5分ごとに試し続けないためでもある。
 * 設定にはしない。
 */
export const NOTICE_EXPIRY_MS = 24 * 60 * 60 * 1000;

/**
 * 断った理由を、Issue に知らせるかを決める。
 *
 * 次のすべてを満たすときに、知らせる。
 * - 理由を決めたラベルが、本人のものである(`byViewer`)
 * - そのラベルの出来事が、断った時刻の `DECLINE_NOTICE_FRESH_MS` 以内である。時刻が読めなければ、知らせない
 * - 理由が、文を持つ(`declineNoticeText`)
 *
 * @param input `reason` は断った理由。`byViewer` はラベルが本人のものか。`labeledAt` は確かめたラベルの出来事の時刻。`decidedAt` は断った時刻。
 */
export function shouldNoticeDecline(input: {
  readonly reason: IssueDeclineReason;
  readonly byViewer: boolean;
  readonly labeledAt: Date | null;
  readonly decidedAt: Date;
}): boolean {
  if (!input.byViewer || input.labeledAt === null) return false;
  if (
    input.decidedAt.getTime() - input.labeledAt.getTime() >
    DECLINE_NOTICE_FRESH_MS
  ) {
    return false;
  }
  return declineNoticeText(input.reason) !== undefined;
}

/**
 * 知らせが、書かずに書き終えたことにするほど、古いかを答える。
 *
 * @param decidedAt 足す文を GitHub から読んだ時刻か、断ると決めた時刻。
 * @param now 今の時刻。
 */
export function isNoticeExpired(decidedAt: Date, now: Date): boolean {
  return now.getTime() - decidedAt.getTime() > NOTICE_EXPIRY_MS;
}
