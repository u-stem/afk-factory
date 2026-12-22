import type {
  ImprovableFailureKind,
  ProposalRecord,
} from "@/server/domain/improvement-proposal";
import type { NewWorkItem } from "@/server/domain/work-item";

/** 足す提案の、元の失敗。 */
type NewProposal = {
  /** リポジトリの正式な表記(`owner/name`)。 */
  readonly repository: string;
  readonly failureKind: ImprovableFailureKind;
  /** 通らなかった検証の名前。検証で分けない失敗か、名前がなかった失敗は null。 */
  readonly failedCheck: string | null;
};

/**
 * 改善の提案(繰り返す失敗を直す作業項目)の、元の失敗の保存先。
 *
 * 追加元が `improvement` の項目には、元の失敗を持たない、指示の見直しの項目もある。この保存先は、それを提案に数えない。
 *
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 */
export interface ImprovementProposalStore {
  /**
   * 足した提案を、すべて返す。
   *
   * 提案の作業項目の、今の状態と、完了か中止になった時刻と、削除した時刻を添える。
   * 削除の印のある項目も含める。完全に消した項目の提案は、含めない。
   * 並びは、足した古い順にする。同じ時刻なら、作業項目の ID の順にする。
   */
  list(): readonly ProposalRecord[];

  /**
   * 終わっていない提案の数を返す。
   *
   * 数えるのは、元の失敗の記録がある項目のうち、削除の印がなく、完了でも中止でもないものである。
   * 追加元では数えない。同じ追加元の、指示の見直しの項目が、次の提案を止めないため。
   */
  countUnfinished(): number;

  /**
   * `since` 以後に、マージされた作業項目の数を返す。
   *
   * 数えるのは、実装の流れの項目のうち、追加元が `improvement` でないものである。
   * 状態の履歴に、理由 `pr_merged` の行があり、その時刻が `since` 以後の項目を、1項目に1つと数える。
   * 削除の印のある項目も数える。
   *
   * @param since この時刻(含む)以後にマージを取り込んだ項目だけを数える。
   */
  countMergedSince(since: Date): number;

  /**
   * 提案を足す。作業項目と、元の失敗の記録を、1つのトランザクションで書く。
   *
   * 途中で止まっても、記録のない提案の項目が残らない。
   * 記録の `createdAt` は、作業項目の登録日時と同じにする。
   *
   * @param input 足す作業項目(状態と入口は決めてある)と、元の失敗。
   */
  add(input: {
    readonly item: NewWorkItem;
    readonly proposal: NewProposal;
  }): void;
}
