import type { NewWorkItem } from "@/server/domain/work-item";
import type { NewWorkItemImage } from "@/server/domain/work-item-image";

/**
 * 「対応する」にしながらタスクを足した結果。
 *
 * - `not_found`: その番号の案がない。何も書かない
 * - `already_linked`: 生きているタスクが、もう結んである。扱いだけを「対応する」にし、タスクは足さない
 * - `created`: タスクを足して、結んだ。`number` は、足したタスクの通し番号
 */
export type AcceptWithWorkItemResult =
  | { readonly kind: "not_found" }
  | { readonly kind: "already_linked" }
  | { readonly kind: "created"; readonly number: number };

/**
 * 改善案から足したタスクの、結びの保存先。
 *
 * 結びを書くのは、案の行の「タスクを足す」で足すタスクと、案を「対応する」にしたときに足すタスクである。
 * 結びを読むのは、案の一覧(`AuditProposalStore.read`)である。
 */
export interface AuditProposalLinkStore {
  /**
   * 案から、タスクを足す。タスクと、付ける画像と、案との結びを、1つのトランザクションで書く。
   *
   * その番号の案がなければ、何も書かず false を返す。案の扱いは、変えない。
   * 結びの時刻は、タスクの登録日時と同じにする。
   *
   * @param input `item` は足すタスク(状態と入口は決めてある)。`images` は付ける画像で、並びは付ける順。`proposalNumber` は案の番号。
   * @returns 足したら true。案がなければ false。
   */
  addLinkedWorkItem(input: {
    readonly item: NewWorkItem;
    readonly images: readonly NewWorkItemImage[];
    readonly proposalNumber: number;
  }): boolean;

  /**
   * 案に、生きているタスクが結んであるかを答える。
   *
   * 生きているとは、削除の印がなく、中止でないことである。完了は、生きている。
   * タスクを作る前に、作らずに済むかを確かめるために使う。確かめと書き込みの間に変わりうるので、書くときは `acceptWithWorkItem` が確かめ直す。
   *
   * @param proposalNumber 案の番号。
   */
  hasLiveWorkItem(proposalNumber: number): boolean;

  /**
   * 案の扱いを「対応する」にして、タスクを足し、案に結ぶ。1つのトランザクションで書く。
   *
   * トランザクションの中で、案の有無と、生きている結んだタスクの有無を確かめる。
   * 生きているタスクが、もう結んであれば、タスクは足さず、扱いだけを「対応する」にする。
   * 「対応する」から未決に戻して、また「対応する」にしても、タスクが重ならないようにするため。
   * 結びの時刻は、タスクの登録日時と同じにする。
   *
   * @param input `item` は足すタスク(状態と入口は決めてある)。`proposalNumber` は案の番号。
   */
  acceptWithWorkItem(input: {
    readonly item: NewWorkItem;
    readonly proposalNumber: number;
  }): AcceptWithWorkItemResult;
}
