import type { FindingEntryFacts } from "@/server/domain/finding-fix-status";

/** レビューの指摘1件を運んだ、依頼の中身1件。 */
export type FindingEntryRecord = {
  /** 指摘を書いたレビューの実行の ID。 */
  readonly reviewRunId: string;
  /** レビュー報告の中での指摘の位置。0 から数える。 */
  readonly findingIndex: number;
  /** 依頼を受けた、元のタスクの ID。 */
  readonly workItemId: string;
  readonly facts: FindingEntryFacts;
};

/**
 * レビューの指摘が、依頼でどう運ばれたかを読む保存先。
 *
 * 画面が、レビューの結果の指摘ごとに、直し方の状態(`judgeFindingFix`)を出すのに使う。
 * 状態は保存しない。依頼の中身、依頼、修正の実行の記録を、読むときに結ぶ。
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。
 */
export interface FindingFixStore {
  /**
   * レビューの実行の指摘を運んだ、依頼の中身を返す。
   *
   * 取り下げた依頼と、実行を始めた依頼と、並んでいる依頼の中身を含む。持ち越した指摘は、持ち越した先の中身も含むので、同じ指摘が複数の中身に並ぶ。
   * 並びは決めない。
   *
   * @param reviewRunId 指摘を書いたレビューの実行の ID。
   * @returns 中身。指摘を渡していない実行は空。
   */
  listByReviewRun(reviewRunId: string): readonly FindingEntryRecord[];
}
