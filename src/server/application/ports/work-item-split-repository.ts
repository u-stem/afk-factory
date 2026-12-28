import type { WorkItemLink } from "@/server/domain/work-item";
import type {
  ChildArrival,
  ChildState,
  SplitChild,
  SplitSibling,
} from "@/server/domain/work-item-split";

/**
 * 分けたサブタスクの1件の、タスクへのリンクと、順番と、ブロック元の順番と、ごみ箱にあるかと、かかった費用。
 *
 * 親の詳細が、サブタスクの状態と順番と費用の合計を出し、サブタスクへたどるのに使う。
 */
export type SplitChildLink = WorkItemLink &
  Pick<SplitChild, "order" | "dependsOn"> &
  Pick<ChildState, "deleted"> & {
    /** サブタスクのすべての実行(失敗した回を含む)の費用の合計(米ドル)。実行がなければ 0。サブタスクの PR のレビューは、別のタスクなので含まない。 */
    readonly costUsd: number;
  };

/** タスクの分割。人が分ける案のある設計を承認して、タスクをサブタスクに分けたことの記録。 */
type WorkItemSplit = {
  readonly parentId: string;
  /** 分ける案を書いた設計の実行。 */
  readonly runId: string;
  /** 人が承認したときに見ていた設計の指紋。 */
  readonly approvedDigest: string;
  readonly createdAt: Date;
};

/**
 * タスクの分割の保存先。書くのは、サブタスクがレビューに着いたことだけである。
 *
 * 分割は、設計の承認と同じトランザクションで、タスクの保存先が書く(`WorkItemRepository.approveSplit`)。
 */
export interface WorkItemSplitRepository {
  /** 親のタスクの分割を読む。分けていなければ undefined。 */
  findByParent(parentId: string): WorkItemSplit | undefined;
  /**
   * 渡したタスクのうち、サブタスクに分けた親(分割の行を持つタスク)の ID を読む。
   *
   * 一覧のタスクごとに問い合わせを足さないよう、まとめて読む。
   */
  listParentsAmong(ids: readonly string[]): ReadonlySet<string>;
  /** サブタスクの親の ID を読む。分けたサブタスクでなければ undefined。 */
  findParentOf(childId: string): string | undefined;
  /** 親のタスクのサブタスクを、順番(`order`)の順に読む。分けていなければ空。 */
  listChildren(parentId: string): readonly SplitChild[];
  /**
   * 親のタスクのサブタスクを、今の状態と、ごみ箱にあるかと一緒に、順番(`order`)の順に読む。分けていなければ空。
   *
   * ごみ箱のサブタスクも読む。ごみ箱のサブタスクは、完了していないサブタスクとして数えるため(`ChildState`)。
   * 状態が読めないサブタスクは、着手待ちとして返す。完了にもマージ済みにも数えず、数からも外さない。
   */
  listChildStates(parentId: string): readonly (SplitChild & ChildState)[];
  /**
   * 渡した親のタスクごとに、サブタスクの今の状態と、ごみ箱にあるかを、順番(`order`)の順に読む。
   *
   * 一覧のタスクごとに問い合わせを足さないよう、まとめて読む。数え方は `listChildStates` と同じである。
   * 分けていない親は、写しに含めない。
   */
  listChildStatesAmong(
    parentIds: readonly string[],
  ): ReadonlyMap<string, readonly ChildState[]>;
  /**
   * 親のタスクのサブタスクを、タスクへのリンクと一緒に、順番(`order`)の順に読む。分けていなければ空。
   *
   * ごみ箱のサブタスクも読む(`deleted`)。サブタスクの進み具合の分母に入れるため(`childrenProgressOf`)。
   * 状態が読めないサブタスクは、`listChildStates` と同じく、着手待ちとして返す。
   */
  listChildLinks(parentId: string): readonly SplitChildLink[];
  /**
   * サブタスクが PR 前のレビューに着いたことを書き、ほかのサブタスクを、順番(`order`)の順に読む。もう着いていれば、範囲を書き換える。
   * サブタスクを着手待ちに戻すと、保存先が記録を消す(`WorkItemRepository.setStatus`)。
   *
   * 書くのと読むのを、1つのトランザクションにする。同時に着いた2つのサブタスクが、どちらも自分を最後でないと読まないためである。
   *
   * @param childId 着いたサブタスクの ID。
   * @param arrival サブタスクの変更の範囲。
   * @returns ほかのサブタスク。ごみ箱のサブタスクも含める。分けたサブタスクでなければ undefined。
   */
  recordArrival(
    childId: string,
    arrival: ChildArrival,
  ): readonly SplitSibling[] | undefined;
}
