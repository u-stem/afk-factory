import { APP_NAME } from "@/server/domain/app-name";
import { FACTORY_POST_MARKER } from "@/server/domain/github-comment";
import { isOneOf } from "@/server/domain/is-one-of";
import { workItemRef } from "@/server/domain/work-item-ref";

/**
 * 元の Issue を閉じる予定の、状態。
 *
 * - `keep_open`: 予定を持たない。変更不要で完了にしたタスクでは、人が閉じないと選んだことを表す
 * - `pending`: 閉じる予定で、まだ済んでいない
 * - `closed`: 閉じた。すでに閉じていたことを読んだときも、これである
 * - `failed`: 期限を過ぎて、閉じられなかった
 */
export type IssueCloseState = "keep_open" | "pending" | "closed" | "failed";

/** 閉じる予定の記録。予定を足した時刻と、済んだ時刻。 */
export type IssueClosureRecord = {
  readonly requestedAt: Date;
  /** 閉じる前のコメントを書き終えた時刻。書き終えていなければ null。 */
  readonly commentedAt: Date | null;
  /** 閉じた時刻。閉じていなければ null。 */
  readonly closedAt: Date | null;
  /** 期限を過ぎて、あきらめた時刻。あきらめていなければ null。 */
  readonly gaveUpAt: Date | null;
};

/**
 * 元の Issue を閉じる予定の、状態を決める。
 *
 * 閉じた記録が、あきらめた記録より先に立つ。
 *
 * @param record 予定の記録。予定がなければ(人が閉じないと選んだ)undefined。
 */
export function issueCloseStateOf(
  record: IssueClosureRecord | undefined,
): IssueCloseState {
  if (record === undefined) return "keep_open";
  if (record.closedAt !== null) return "closed";
  return record.gaveUpAt === null ? "pending" : "failed";
}

/**
 * 元の Issue を閉じた理由。
 *
 * - `no_change_needed`: 人が、変更不要で完了にして、「元の Issue も閉じる」を選んだ
 * - `children_done`: タスクをサブタスクに分け、サブタスクがすべて完了したので、ファクトリーが親を完了にした
 * - `left_open_after_merge`: PR のマージで完了した後に、元の Issue が開いたまま残っていたので、人か、任せたエージェントが閉じると選んだ。状態の履歴の理由ではない
 */
export type IssueClosureReason = (typeof ISSUE_CLOSURE_REASONS)[number];

// 閉じた理由の一覧。閉じる予定の行が、理由の列に持つ値である。
const ISSUE_CLOSURE_REASONS = [
  "no_change_needed",
  "children_done",
  "left_open_after_merge",
] as const;

/**
 * 値が、閉じた理由の1つか。
 *
 * @param value 保存先から読んだ文字列か、状態の履歴の理由。
 */
export function isIssueClosureReason(
  value: string,
): value is IssueClosureReason {
  return isOneOf(ISSUE_CLOSURE_REASONS, value);
}

/**
 * タスクを完了にしたことを、閉じた後の Issue に知らせるコメントの全文。
 *
 * 閉じる操作が通った後に書く。閉じられていない Issue に、閉じたと書かないため。
 *
 * 1行目は、ファクトリーの書いたコメントの印(`FACTORY_POST_MARKER`)にする。Issue を足したことの知らせ(`addedNoticeText`)と同じ決まりである。
 * Issue の文も、エージェントの文も、写さない。この Mac の場所も、書かない。
 *
 * @param workItemNumber 画面に出る、タスクの通し番号。
 * @param reason 閉じた理由。省くと、変更不要で完了にしたとき。
 */
export function issueClosingNoticeText(
  workItemNumber: number,
  reason: IssueClosureReason = "no_change_needed",
): string {
  switch (reason) {
    case "no_change_needed":
      return [
        FACTORY_POST_MARKER,
        `${APP_NAME} がこの Issue のタスク ${workItemRef(workItemNumber)} を変更不要として完了にしました。`,
        "エージェントがすでに解消済みで変更は不要と結論したためです。この Issue を閉じました。",
      ].join("\n");
    case "children_done":
      return [
        FACTORY_POST_MARKER,
        `${APP_NAME} がこの Issue のタスク ${workItemRef(workItemNumber)} を完了にしました。`,
        "タスクを分けたサブタスクが、すべて完了したためです。この Issue を閉じました。",
      ].join("\n");
    case "left_open_after_merge":
      return [
        FACTORY_POST_MARKER,
        `${APP_NAME} がこの Issue のタスク ${workItemRef(workItemNumber)} を、PR のマージで完了にしました。`,
        "その後も Issue が開いていたので、この Issue を閉じました。",
      ].join("\n");
  }
}

/**
 * 閉じる予定を、あきらめるまでの時間(ミリ秒)。予定を足した時刻からである。
 *
 * 閉じられないまま何週間も過ぎた後に、突然閉じない。断られ続ける予定を、いつまでも試し続けないためでもある。
 * 設定にはしない。
 */
export const CLOSE_ISSUE_EXPIRY_MS = 24 * 60 * 60 * 1000;

/**
 * 閉じる予定が、あきらめるほど、古いかを答える。
 *
 * @param requestedAt 予定を足した時刻。
 * @param now 今の時刻。
 */
export function isClosureExpired(requestedAt: Date, now: Date): boolean {
  return now.getTime() - requestedAt.getTime() > CLOSE_ISSUE_EXPIRY_MS;
}
