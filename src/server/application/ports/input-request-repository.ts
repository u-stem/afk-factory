import type { DecisionEntry } from "@/server/domain/decision-entry";
import type { InputBrief } from "@/server/domain/input-brief";
import type { InputRequest } from "@/server/domain/input-request";

/**
 * 入力待ちの止まりの保存先。
 *
 * 止まりを足すことと、続きの実行を始めることは、タスクの状態と同じトランザクションで書く必要があるので、
 * `WorkItemRepository` の `parkForInput` と `startContinuation` が行う。ここは、読むことと、補足を書くことを受け持つ。
 *
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。事実だけは、読み戻せなくても例外にせず、印を付けて返す(`InputRequest.factsUnreadable`)。
 * 開いた止まり(`continuationRunId` も `closedAt` も null)は、タスクに1つまでである。
 */
export interface InputRequestRepository {
  /** タスクの開いた止まりを返す。なければ `undefined` を返す。 */
  findOpen(workItemId: string): InputRequest | undefined;

  /** 実行が止まった止まりを返す。止まらなかった実行には `undefined` を返す。 */
  findByRunId(runId: string): InputRequest | undefined;

  /** 実行が続きとして始まった止まりを返す。続きの実行でなければ `undefined` を返す。 */
  findByContinuationRunId(runId: string): InputRequest | undefined;

  /** タスクの止まりを、止まった新しい順に返す。時刻が同じなら、ID の大きい順にする。 */
  listByWorkItem(workItemId: string): readonly InputRequest[];

  /**
   * 人の答えを待っている開いた止まりを、止まった古い順に返す。時刻が同じなら、ID の順にする。
   *
   * 人の出番に使う。タスクが入力待ちで、削除の印がないものだけを返す。
   */
  listUnanswered(): readonly InputRequest[];

  /**
   * 人が答えた後で、続きの実行を始めていない開いた止まりを、答えた古い順に返す。時刻が同じなら、ID の順にする。
   *
   * 着手に使う。タスクが入力待ちで、削除の印がないものだけを返す。
   */
  listAnswered(): readonly InputRequest[];

  /**
   * 人の答えを待っている開いた止まりの数を返す。
   *
   * タスクが入力待ちで、削除の印がないものだけを数える。答えた後の止まりは、もう人を待っていないので数えない。
   */
  countUnanswered(): number;

  /** 人が答えた後で、続きの実行を始めていない開いた止まりの数を返す。数える止まりは `listAnswered` と同じ。 */
  countAnswered(): number;

  /**
   * 作業のフォルダを持つ実行の上で、続きの実行を始めた止まりごとの、「続ける」を送った入口を返す。長さが、続けた回数である。
   *
   * @param ownerRunId 作業のフォルダを持つ実行の ID(`workTreeOwnerId`)。この実行を `continuesRunId` に持つ続きの実行を、始めた止まりを読む。
   */
  continuedEntriesOn(ownerRunId: string): readonly (DecisionEntry | null)[];

  /**
   * 止まりに、最後の文の要点を書く。すでにあれば、書き換えない。人が読んでいる問いを、替えないためである。
   *
   * @param id 止まりの ID。
   * @param brief 要点。
   */
  recordBrief(id: string, brief: InputBrief): void;

  /**
   * 開いた止まりに、補足と答えた時刻と入口を書く。
   *
   * タスクが入力待ちで、止まりが開いていて、まだ答えていないときだけ書く。確かめと書き込みは、1つのトランザクションで行う。
   *
   * @param id 止まりの ID。
   * @param note 人の補足。ないときは null。
   * @param at 答えた時刻。
   * @param entry 「続ける」を送った入口。
   * @returns 書いたら true。条件に合わなければ、何も書かずに false。
   */
  answer(
    id: string,
    note: string | null,
    at: Date,
    entry: DecisionEntry,
  ): boolean;

  /**
   * 開いた止まりを、閉じる。やり直しが、作業のフォルダを消す前に、続きの実行と答えを止めるために使う。
   *
   * 続きの実行も、閉じた時刻もない止まりだけを閉じる。閉じた止まりは、開いた止まりではなくなるので、
   * 答えられず、続きの実行も始まらない。答えた時刻と補足は、そのまま残す(`reopen` で、元の状態に戻せる)。
   *
   * @param id 止まりの ID。
   * @param at 閉じた時刻。
   * @returns 閉じたら true。条件に合わなければ、何も書かずに false。
   */
  close(id: string, at: Date): boolean;

  /**
   * `close` で閉じた止まりを、開いた止まりに戻す。作業のフォルダを消せなかったときに、続けられる状態へ戻すために使う。
   *
   * 続きの実行を始めた止まりは、戻さない。閉じている間にタスクの状態が変わっていれば、それに合わせる。
   * 入力待ちのままなら、答えた時刻と入口と補足ごと戻す。中止されていれば、答えた時刻と入口を外して戻す(人の補足は残し、MCP から渡した補足は消す)。
   * 答えが残ると、中止を元に戻したときに、人が「続ける」を押さずに続きが始まるため。
   * それ以外(やり直しで着手待ちに戻ったなど)なら、戻さない。開いた止まりが、着手待ちのタスクに残らないようにするため。
   *
   * @param id 止まりの ID。
   */
  reopen(id: string): void;
}
