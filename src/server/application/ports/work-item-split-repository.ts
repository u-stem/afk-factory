import type { WorkItemLink } from "@/server/domain/work-item";
import type {
  ChildArrival,
  ChildState,
  SplitChild,
  SplitSibling,
} from "@/server/domain/work-item-split";

/**
 * 分けた子の1件の、項目へのリンクと、順番と、頼る前の子と、ごみ箱にあるか。
 *
 * 親の詳細が、子の状態と順番を出し、子へたどるのに使う。
 */
export type SplitChildLink = WorkItemLink &
  Pick<SplitChild, "order" | "dependsOn"> &
  Pick<ChildState, "deleted">;

/** 作業項目の分割。人が分ける案のある設計を承認して、項目を子に分けたことの記録。 */
type WorkItemSplit = {
  readonly parentId: string;
  /** 分ける案を書いた設計の実行。 */
  readonly runId: string;
  /** 人が承認したときに見ていた設計の指紋。 */
  readonly approvedDigest: string;
  readonly createdAt: Date;
};

/**
 * 作業項目の分割の保存先。書くのは、子がレビューに着いたことだけである。
 *
 * 分割は、設計の承認と同じトランザクションで、作業項目の保存先が書く(`WorkItemRepository.approveSplit`)。
 */
export interface WorkItemSplitRepository {
  /** 親の項目の分割を読む。分けていなければ undefined。 */
  findByParent(parentId: string): WorkItemSplit | undefined;
  /**
   * 渡した項目のうち、子に分けた親(分割の行を持つ項目)の ID を読む。
   *
   * 一覧の項目ごとに問い合わせを足さないよう、まとめて読む。
   */
  listParentsAmong(ids: readonly string[]): ReadonlySet<string>;
  /** 子の項目の親の ID を読む。分けた子でなければ undefined。 */
  findParentOf(childId: string): string | undefined;
  /** 親の項目の子を、順番(`order`)の順に読む。分けていなければ空。 */
  listChildren(parentId: string): readonly SplitChild[];
  /**
   * 親の項目の子を、今の状態と、ごみ箱にあるかと一緒に、順番(`order`)の順に読む。分けていなければ空。
   *
   * ごみ箱の子も読む。ごみ箱の子は、完了していない子として数えるため(`ChildState`)。
   * 状態が読めない子は、着手待ちとして返す。完了にもマージ済みにも数えず、数からも外さない。
   */
  listChildStates(parentId: string): readonly (SplitChild & ChildState)[];
  /**
   * 渡した親の項目ごとに、子の今の状態と、ごみ箱にあるかを、順番(`order`)の順に読む。
   *
   * 一覧の項目ごとに問い合わせを足さないよう、まとめて読む。数え方は `listChildStates` と同じである。
   * 分けていない親は、写しに含めない。
   */
  listChildStatesAmong(
    parentIds: readonly string[],
  ): ReadonlyMap<string, readonly ChildState[]>;
  /**
   * 親の項目の子を、項目へのリンクと一緒に、順番(`order`)の順に読む。分けていなければ空。
   *
   * ごみ箱の子も読む(`deleted`)。子の進み具合の分母に入れるため(`childrenProgressOf`)。
   * 状態が読めない子は、`listChildStates` と同じく、着手待ちとして返す。
   */
  listChildLinks(parentId: string): readonly SplitChildLink[];
  /**
   * 子が PR 前のレビューに着いたことを書き、ほかの子を、順番(`order`)の順に読む。もう着いていれば、範囲を書き換える。
   * 子を着手待ちに戻すと、保存先が記録を消す(`WorkItemRepository.setStatus`)。
   *
   * 書くのと読むのを、1つのトランザクションにする。同時に着いた2つの子が、どちらも自分を最後でないと読まないためである。
   *
   * @param childId 着いた子の作業項目の ID。
   * @param arrival 子の変更の範囲。
   * @returns ほかの子。ごみ箱の子も含める。分けた子でなければ undefined。
   */
  recordArrival(
    childId: string,
    arrival: ChildArrival,
  ): readonly SplitSibling[] | undefined;
}
