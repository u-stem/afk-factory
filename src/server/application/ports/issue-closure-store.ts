import type { DecisionEntry } from "@/server/domain/decision-entry";
import type {
  IssueClosureReason,
  IssueClosureRecord,
} from "@/server/domain/issue-closure";

/** 元の Issue を閉じる予定のうち、まだ済んでいないもの。閉じていないものと、閉じた後のコメントが残るもの。 */
export type PendingClosure = {
  /** Issue の ID(GraphQL のノードの ID)。 */
  readonly issueId: string;
  /** Issue のあるリポジトリと番号。ログに出す。 */
  readonly repository: string;
  readonly number: number;
  /** 画面に出る、タスクの通し番号。閉じた後のコメントに書く。タスクを完全に消した予定は、読めないので null。 */
  readonly workItemNumber: number | null;
  /** 予定を足した時刻。期限の起点になる(`isClosureExpired`)。 */
  readonly requestedAt: Date;
  /** 閉じた時刻。閉じていなければ null。閉じていて、コメントが残る予定は、閉じる操作もしない。 */
  readonly closedAt: Date | null;
  /** 閉じた後のコメントを書き終えた時刻。書き終えていなければ null。書き終えた予定は、コメントを書き直さない。 */
  readonly commentedAt: Date | null;
  /** 閉じる理由。閉じた後のコメントの文を決める。 */
  readonly reason: IssueClosureReason;
  /** タスクがごみ箱にあるか。ごみ箱にある間は、試さない。期限を過ぎていれば、あきらめる。 */
  readonly inTrash: boolean;
};

/**
 * 変更不要で完了にしたタスクと、サブタスクがすべて完了した親と、マージの後に残っていて閉じると選んだタスクの、元の Issue を閉じる予定の保存先。
 *
 * 完了と一緒に閉じる予定は、完了と同じトランザクションで足す(`WorkItemRepository.finish` の `closeIssue`)。
 * ここは、完了した後に選んだ予定を足すこと(`request`)と、読むことと、済んだ記録を書くことを受け持つ。
 * 人が閉じないと選んだタスクは、予定を持たない。
 */
export interface IssueClosureStore {
  /**
   * タスクの元の Issue を閉じる予定を返す。予定がなければ(閉じないと選んだ、元が Issue でない)undefined を返す。
   *
   * @param workItemId タスクの ID。
   */
  findByWorkItem(workItemId: string): IssueClosureRecord | undefined;

  /**
   * 完了した後に、人か、任せたエージェントが閉じると選んだ Issue の予定を足す。
   *
   * あきらめた予定があれば、同じ行の時刻と理由と入口を入れ直し、もう一度試すようにする。
   * 進行中の予定と、閉じた予定は、変えない。
   *
   * @param issueId Issue の ID。記録のある Issue だけを渡す。
   * @param reason 閉じる理由。
   * @param at 閉じると選んだ時刻。期限の起点になる。
   * @param entry 閉じると選んだ入口。
   */
  request(
    issueId: string,
    reason: IssueClosureReason,
    at: Date,
    entry: DecisionEntry,
  ): void;

  /**
   * まだ済んでいない予定を、足した時刻の古い順に返す。時刻が同じなら、Issue の ID の順にする。
   *
   * 済んだ予定(閉じて、コメントも済んだ。あきらめた)は含めない。
   * ごみ箱にあるタスクの予定は、含めて、印(`inTrash`)を付ける。期限を過ぎた予定を、あきらめるためである。
   * タスクを完全に消した予定も、含める。タスクを指さないので、番号(`workItemNumber`)は null である。同じく、期限を過ぎた予定を、あきらめるためである。
   * 設定の「Issue からの追加」が切れていても、外したリポジトリでも、含める。設定は、ファクトリーが Issue を足すかを決めるもので、閉じるかは、予定を足すときに決まっているためである。
   */
  listPending(): readonly PendingClosure[];

  /**
   * 閉じた後のコメントを書き終えたと記録する。書けたときと、書けたか分からないまま試し直さないと決めたときに呼ぶ。
   *
   * @param issueId Issue の ID。
   * @param at 書き終えた時刻。
   */
  markCommented(issueId: string, at: Date): void;

  /**
   * ファクトリーが Issue を閉じたと記録する。コメントは、まだ書いていない。
   *
   * @param issueId Issue の ID。
   * @param at 閉じた時刻。
   */
  markClosed(issueId: string, at: Date): void;

  /**
   * 最初から閉じていた Issue だと記録する。ほかの人が閉じたもので、コメントも書かない。
   * 閉じたことと、コメントが済んだことを、同じ時刻で記録する。
   *
   * @param issueId Issue の ID。
   * @param at 閉じていたことを確かめた時刻。
   */
  markClosedByOther(issueId: string, at: Date): void;

  /**
   * 期限を過ぎて、あきらめたと記録する。閉じていないときは閉じるのを、閉じた後のコメントが残るときはコメントを、あきらめる。
   * 閉じた予定の状態は、あきらめた後も「閉じた」のままである(`issueCloseStateOf`)。コメントとコメントの印だけが、書かれないまま残る。
   *
   * @param issueId Issue の ID。
   * @param at あきらめた時刻。
   */
  markGaveUp(issueId: string, at: Date): void;
}
