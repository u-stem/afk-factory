import type { IssueClosureRecord } from "@/server/domain/issue-closure";

/** 元の Issue を閉じる予定のうち、まだ済んでいないもの。 */
export type PendingClosure = {
  /** Issue の ID(GraphQL のノードの ID)。 */
  readonly issueId: string;
  /** Issue のあるリポジトリと番号。ログに出す。 */
  readonly repository: string;
  readonly number: number;
  /** 画面に出る、作業項目の通し番号。閉じる前のコメントに書く。 */
  readonly workItemNumber: number;
  /** 人が閉じると選んだ時刻。期限の起点になる(`isClosureExpired`)。 */
  readonly requestedAt: Date;
  /** 閉じる前のコメントを書き終えた時刻。書き終えていなければ null。書き終えた予定は、コメントを書き直さない。 */
  readonly commentedAt: Date | null;
};

/**
 * 変更不要で完了にした項目の、元の Issue を閉じる予定の保存先。
 *
 * 予定を足すのは、完了と同じトランザクションである(`WorkItemRepository.finish` の `closeIssue`)。ここは、読むことと、済んだ記録を書くことを受け持つ。
 * 人が閉じないと選んだ項目は、予定を持たない。
 */
export interface IssueClosureStore {
  /**
   * 作業項目の元の Issue を閉じる予定を返す。予定がなければ(閉じないと選んだ、元が Issue でない)undefined を返す。
   *
   * @param workItemId 作業項目の ID。
   */
  findByWorkItem(workItemId: string): IssueClosureRecord | undefined;

  /**
   * まだ済んでいない予定を、人が選んだ時刻の古い順に返す。時刻が同じなら、Issue の ID の順にする。
   *
   * 済んだ予定(閉じた、あきらめた)は含めない。作業項目を完全に消して、番号が読めない予定も含めない。
   * 設定の「Issue からの追加」が切れていても、外したリポジトリでも、含める。人が押して頼んだ操作だからである。
   */
  listPending(): readonly PendingClosure[];

  /**
   * 閉じる前のコメントを書き終えたと記録する。書けたときと、書けたか分からないまま試し直さないと決めたときに呼ぶ。
   *
   * @param issueId Issue の ID。
   * @param at 書き終えた時刻。
   */
  markCommented(issueId: string, at: Date): void;

  /**
   * Issue を閉じたと記録する。すでに閉じていたことを読んだときも呼ぶ。
   *
   * @param issueId Issue の ID。
   * @param at 閉じたことを確かめた時刻。
   */
  markClosed(issueId: string, at: Date): void;

  /**
   * 期限を過ぎて、閉じるのをあきらめたと記録する。閉じた予定には書かない。
   *
   * @param issueId Issue の ID。
   * @param at あきらめた時刻。
   */
  markGaveUp(issueId: string, at: Date): void;
}
