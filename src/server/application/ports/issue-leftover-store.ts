import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { IssueClosureRecord } from "@/server/domain/issue-closure";
import type {
  IssueLeftoverRecord,
  LeftoverIssueAction,
  LeftoverObservation,
} from "@/server/domain/issue-leftover";

/** マージで完了したタスクと、その PR と、元の Issue。元の Issue が残っていないかを確かめる対象である。 */
export type IssueLeftoverTarget = {
  readonly workItemId: string;
  /** 画面に出る、タスクの通し番号。 */
  readonly workItemNumber: number;
  readonly title: string;
  /** PR を作った実行の ID。PR の本文の控えを引くのに使う。 */
  readonly runId: string;
  /** マージを取り込んだ時刻。 */
  readonly mergedAt: Date;
  /** マージした PR。`repositoryId` は、実行が GitHub の ID を持たなければ null。番号と URL は、記録がなければ null。 */
  readonly pullRequest: {
    readonly repository: string;
    readonly repositoryId: string | null;
    readonly number: number | null;
    readonly url: string | null;
  };
  /** 元の Issue。`id` は GraphQL のノードの ID。 */
  readonly issue: {
    readonly id: string;
    readonly repository: string;
    readonly repositoryId: string;
    readonly number: number;
    readonly url: string;
  };
  /** 見張りの記録。まだ一度も読んでいなければ undefined。 */
  readonly record: IssueLeftoverRecord | undefined;
  /** 元の Issue を閉じる予定。予定がなければ undefined。 */
  readonly closure: IssueClosureRecord | undefined;
};

/** マージの後に残った元の Issue について、選んだことと、その入口。 */
export type LeftoverDecision = {
  readonly action: LeftoverIssueAction;
  readonly entry: DecisionEntry | null;
};

/**
 * マージで完了したタスクの、元の Issue が開いたまま残っていないかの記録の保存先。
 *
 * 対象は、次をすべて満たすタスクである。
 * - 完了で、削除の印がなく、種別がレビューでない
 * - PR のマージを取り込んだ履歴(`pr_merged`)がある。いちばん新しい行が結ぶ実行を、PR を作った実行とする
 * - 元の Issue の記録が結ばれている。設計で分けたサブタスクは、記録を持たないので、対象にならない
 */
export interface IssueLeftoverStore {
  /** 対象のうち、閉じたとも、残すと決めたとも記録していないものを、マージの新しい順に返す。マージの時刻が同じなら、タスクの番号の大きい順にする。 */
  listTargets(): readonly IssueLeftoverTarget[];

  /**
   * タスクの対象を返す。対象でないか、閉じたか、残すと決めたと記録していれば undefined。
   *
   * @param workItemId タスクの ID。
   */
  findTarget(workItemId: string): IssueLeftoverTarget | undefined;

  /**
   * 1回の読み出しの結果を、1つのトランザクションで記録する。閉じたと記録した Issue は、変えない。
   *
   * @param observations Issue の ID から、読んだ様子への写し。
   * @param at 読んだ時刻。
   */
  record(
    observations: ReadonlyMap<string, LeftoverObservation>,
    at: Date,
  ): void;

  /**
   * 人か、任せたエージェントが、開いたまま残すと決めたと記録する。以後は、対象に含めない。
   *
   * @param issueId Issue の ID。見張りが一度は読んだ Issue だけを渡す。
   * @param at 決めた時刻。
   * @param entry 決めた入口。
   */
  keep(issueId: string, at: Date, entry: DecisionEntry): void;

  /**
   * タスクの元の Issue について、マージの後に選んだことを返す。
   *
   * 残すと決めたときは `keep` である。閉じると選んだ予定(理由が `left_open_after_merge`)が、閉じてあるか、あきらめられていなければ `close` である。
   * 残すと決めた記録が、先に立つ。
   *
   * @param workItemId タスクの ID。
   * @returns 選んだことと、その入口。入口を記録していないか、知らない値なら null。何も選んでいなければ undefined。
   */
  decisionOf(workItemId: string): LeftoverDecision | undefined;
}
