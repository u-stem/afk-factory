import type { NewWorkItem } from "@/server/domain/work-item";
import type { NewWorkItemImage } from "@/server/domain/work-item-image";

/**
 * 「対応する」にしながら項目を足した結果。
 *
 * - `not_found`: その番号の案がない。何も書かない
 * - `already_linked`: 生きている項目が、もう結んである。扱いだけを「対応する」にし、項目は足さない
 * - `created`: 項目を足して、結んだ。`number` は、足した項目の通し番号
 */
export type AcceptWithWorkItemResult =
  | { readonly kind: "not_found" }
  | { readonly kind: "already_linked" }
  | { readonly kind: "created"; readonly number: number };

/**
 * 改善案から足した作業項目の、結びの保存先。
 *
 * 結びを書くのは、案の行の「作業項目を足す」で足す項目と、案を「対応する」にしたときに足す項目である。
 * 結びを読むのは、案の一覧(`AuditProposalStore.read`)である。
 */
export interface AuditProposalLinkStore {
  /**
   * 案から、作業項目を足す。項目と、付ける画像と、案との結びを、1つのトランザクションで書く。
   *
   * その番号の案がなければ、何も書かず false を返す。案の扱いは、変えない。
   * 結びの時刻は、作業項目の登録日時と同じにする。
   *
   * @param input `item` は足す作業項目(状態と入口は決めてある)。`images` は付ける画像で、並びは付ける順。`proposalNumber` は案の番号。
   * @returns 足したら true。案がなければ false。
   */
  addLinkedWorkItem(input: {
    readonly item: NewWorkItem;
    readonly images: readonly NewWorkItemImage[];
    readonly proposalNumber: number;
  }): boolean;

  /**
   * 案に、生きている作業項目が結んであるかを答える。
   *
   * 生きているとは、削除の印がなく、中止でないことである。完了は、生きている。
   * 項目を作る前に、作らずに済むかを確かめるために使う。確かめと書き込みの間に変わりうるので、書くときは `acceptWithWorkItem` が確かめ直す。
   *
   * @param proposalNumber 案の番号。
   */
  hasLiveWorkItem(proposalNumber: number): boolean;

  /**
   * 案の扱いを「対応する」にして、作業項目を足し、案に結ぶ。1つのトランザクションで書く。
   *
   * トランザクションの中で、案の有無と、生きている結んだ項目の有無を確かめる。
   * 生きている項目が、もう結んであれば、項目は足さず、扱いだけを「対応する」にする。
   * 「対応する」から未決に戻して、また「対応する」にしても、項目が重ならないようにするため。
   * 結びの時刻は、作業項目の登録日時と同じにする。
   *
   * @param input `item` は足す作業項目(状態と入口は決めてある)。`proposalNumber` は案の番号。
   */
  acceptWithWorkItem(input: {
    readonly item: NewWorkItem;
    readonly proposalNumber: number;
  }): AcceptWithWorkItemResult;
}
