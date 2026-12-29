import type {
  ImprovableFailureKind,
  ProposalRecord,
} from "@/server/domain/improvement-proposal";
import type { NewWorkItem } from "@/server/domain/work-item";

/** 足す再発防止のタスクの、元の失敗。 */
type NewProposal = {
  /** リポジトリの正式な表記(`owner/name`)。 */
  readonly repository: string;
  readonly failureKind: ImprovableFailureKind;
  /** 通らなかった検証の名前。検証で分けない失敗か、名前がなかった失敗は null。 */
  readonly failedCheck: string | null;
};

/**
 * 再発防止(繰り返す失敗を直すタスク)の、元の失敗の保存先。
 *
 * 追加元が `improvement` のタスクには、元の失敗を持たない、指示の見直しのタスクもある。この保存先は、それを再発防止のタスクに数えない。
 *
 * 読み戻した行の値が正しくなければ、行の ID を付けた例外を投げる。黙って行を飛ばさない。
 */
export interface ImprovementProposalStore {
  /**
   * 足した再発防止のタスクを、すべて返す。
   *
   * 再発防止のタスクの、今の状態と、完了か中止になった時刻と、削除した時刻を添える。
   * 削除の印のあるタスクも含める。完全に消したものは、含めない。
   * 並びは、足した古い順にする。同じ時刻なら、タスクの ID の順にする。
   */
  list(): readonly ProposalRecord[];

  /**
   * 終わっていない再発防止のタスクの数を返す。
   *
   * 数えるのは、元の失敗の記録があるタスクのうち、削除の印がなく、完了でも中止でもないものである。
   * 追加元では数えない。同じ追加元の、指示の見直しのタスクが、次の再発防止のタスクを止めないため。
   */
  countUnfinished(): number;

  /**
   * `since` 以後に、マージされたタスクの数を返す。
   *
   * 数えるのは、実装の流れのタスクのうち、追加元が `improvement` でないものである。
   * 状態の履歴に、理由 `pr_merged` の行があり、その時刻が `since` 以後のタスクを、1タスクに1つと数える。
   * 削除の印のあるタスクも数える。
   *
   * @param since この時刻(含む)以後にマージを取り込んだタスクだけを数える。
   */
  countMergedSince(since: Date): number;

  /**
   * 再発防止のタスクを足す。タスクと、元の失敗の記録を、1つのトランザクションで書く。
   *
   * 途中で止まっても、記録のない再発防止のタスクが残らない。
   * 記録の `createdAt` は、タスクの登録日時と同じにする。
   *
   * @param input 足すタスク(状態と入口は決めてある)と、元の失敗。
   */
  add(input: {
    readonly item: NewWorkItem;
    readonly proposal: NewProposal;
  }): void;
}
