import type { ChildState, SplitChild } from "@/server/domain/work-item-split";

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
 * 作業項目の分割の保存先。読むだけである。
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
   * 状態が読めない子は、待機中として返す。完了にもマージ済みにも数えず、数からも外さない。
   */
  listChildStates(parentId: string): readonly (SplitChild & ChildState)[];
}
