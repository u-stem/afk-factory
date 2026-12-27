import type { WorkItemLink } from "@/server/domain/work-item";
import type {
  ChildArrival,
  ChildState,
  SplitChild,
  SplitSibling,
} from "@/server/domain/work-item-split";

/**
 * 分けたサブ項目の1件の、項目へのリンクと、順番と、ブロック元の順番と、ごみ箱にあるかと、かかった費用。
 *
 * 親の詳細が、サブ項目の状態と順番と費用の合計を出し、サブ項目へたどるのに使う。
 */
export type SplitChildLink = WorkItemLink &
  Pick<SplitChild, "order" | "dependsOn"> &
  Pick<ChildState, "deleted"> & {
    /** サブ項目のすべての実行(失敗した回を含む)の費用の合計(米ドル)。実行がなければ 0。サブ項目の PR のレビューは、別の項目なので含まない。 */
    readonly costUsd: number;
  };

/** 作業項目の分割。人が分ける案のある設計を承認して、項目をサブ項目に分けたことの記録。 */
type WorkItemSplit = {
  readonly parentId: string;
  /** 分ける案を書いた設計の実行。 */
  readonly runId: string;
  /** 人が承認したときに見ていた設計の指紋。 */
  readonly approvedDigest: string;
  readonly createdAt: Date;
};

/**
 * 作業項目の分割の保存先。書くのは、サブ項目がレビューに着いたことだけである。
 *
 * 分割は、設計の承認と同じトランザクションで、作業項目の保存先が書く(`WorkItemRepository.approveSplit`)。
 */
export interface WorkItemSplitRepository {
  /** 親の項目の分割を読む。分けていなければ undefined。 */
  findByParent(parentId: string): WorkItemSplit | undefined;
  /**
   * 渡した項目のうち、サブ項目に分けた親(分割の行を持つ項目)の ID を読む。
   *
   * 一覧の項目ごとに問い合わせを足さないよう、まとめて読む。
   */
  listParentsAmong(ids: readonly string[]): ReadonlySet<string>;
  /** サブ項目の親の ID を読む。分けたサブ項目でなければ undefined。 */
  findParentOf(childId: string): string | undefined;
  /** 親の項目のサブ項目を、順番(`order`)の順に読む。分けていなければ空。 */
  listChildren(parentId: string): readonly SplitChild[];
  /**
   * 親の項目のサブ項目を、今の状態と、ごみ箱にあるかと一緒に、順番(`order`)の順に読む。分けていなければ空。
   *
   * ごみ箱のサブ項目も読む。ごみ箱のサブ項目は、完了していないサブ項目として数えるため(`ChildState`)。
   * 状態が読めないサブ項目は、着手待ちとして返す。完了にもマージ済みにも数えず、数からも外さない。
   */
  listChildStates(parentId: string): readonly (SplitChild & ChildState)[];
  /**
   * 渡した親の項目ごとに、サブ項目の今の状態と、ごみ箱にあるかを、順番(`order`)の順に読む。
   *
   * 一覧の項目ごとに問い合わせを足さないよう、まとめて読む。数え方は `listChildStates` と同じである。
   * 分けていない親は、写しに含めない。
   */
  listChildStatesAmong(
    parentIds: readonly string[],
  ): ReadonlyMap<string, readonly ChildState[]>;
  /**
   * 親の項目のサブ項目を、項目へのリンクと一緒に、順番(`order`)の順に読む。分けていなければ空。
   *
   * ごみ箱のサブ項目も読む(`deleted`)。サブ項目の進み具合の分母に入れるため(`childrenProgressOf`)。
   * 状態が読めないサブ項目は、`listChildStates` と同じく、着手待ちとして返す。
   */
  listChildLinks(parentId: string): readonly SplitChildLink[];
  /**
   * サブ項目が PR 前のレビューに着いたことを書き、ほかのサブ項目を、順番(`order`)の順に読む。もう着いていれば、範囲を書き換える。
   * サブ項目を着手待ちに戻すと、保存先が記録を消す(`WorkItemRepository.setStatus`)。
   *
   * 書くのと読むのを、1つのトランザクションにする。同時に着いた2つのサブ項目が、どちらも自分を最後でないと読まないためである。
   *
   * @param childId 着いたサブ項目の ID。
   * @param arrival サブ項目の変更の範囲。
   * @returns ほかのサブ項目。ごみ箱のサブ項目も含める。分けたサブ項目でなければ undefined。
   */
  recordArrival(
    childId: string,
    arrival: ChildArrival,
  ): readonly SplitSibling[] | undefined;
}
