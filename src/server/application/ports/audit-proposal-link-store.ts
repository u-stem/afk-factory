import type { NewWorkItem } from "@/server/domain/work-item";

/**
 * 改善の案から足した作業項目の、結びの保存先。
 *
 * 結びは、案の行の「作業項目を足す」から足した項目だけが持つ。案の扱いは、結びで変えない。
 * 結びを読むのは、案の一覧(`AuditProposalStore.read`)である。
 */
export interface AuditProposalLinkStore {
  /**
   * 案から、作業項目を足す。項目と、案との結びを、1つのトランザクションで書く。
   *
   * その番号の案がなければ、何も書かず false を返す。案の扱いは、変えない。
   * 結びの時刻は、作業項目の登録日時と同じにする。
   *
   * @param input `item` は足す作業項目(状態と入口は決めてある)。`proposalNumber` は案の番号。
   * @returns 足したら true。案がなければ false。
   */
  addLinkedWorkItem(input: {
    readonly item: NewWorkItem;
    readonly proposalNumber: number;
  }): boolean;
}
