import type { NewWorkItem } from "@/server/domain/work-item";

/** 提案から足したタスクの、結びの保存先。結びを読むのは、提案の台帳(`AuditProposalStore`)である。 */
export interface AuditProposalLinkStore {
  /**
   * 案から、タスクを足す。タスクと、案との結びと、案の扱い(`accepted`)を、1つのトランザクションで書く。
   *
   * 結びの時刻は、タスクの登録日時と同じにする。
   *
   * @param input `item` は足すタスク(状態と入口は決めてある)。`proposalNumber` は、いまある案の番号。ない番号なら、何も書かずに投げる。
   */
  addWorkItem(input: {
    readonly item: NewWorkItem;
    readonly proposalNumber: number;
  }): void;
}
