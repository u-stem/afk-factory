import type { AuditDefect } from "@/server/domain/audit-defect";
import type { AuditProposalTreatment } from "@/server/domain/audit-proposal";
import type { NewWorkItem } from "@/server/domain/work-item";

/**
 * 不具合からタスクを追加した結果。
 *
 * - `not_found`: その番号の不具合がない。何も書かない
 * - `already_linked`: 生きているタスクが、もうある。扱いだけを `accepted` にし、タスクは追加しない
 * - `created`: タスクを追加して結んだ。`number` は、追加したタスクの通し番号
 */
export type AcceptDefectResult =
  | { readonly kind: "not_found" }
  | { readonly kind: "already_linked" }
  | { readonly kind: "created"; readonly number: number };

/**
 * 監査が見つけた、プロダクトのコードの不具合の保存先。
 *
 * 不具合を書くのは、ここではない。監査の報告が確定する状態の変更が、同じトランザクションで書く(`StatusChange` の `auditDefects`)。
 * ここが書くのは、人が選ぶ扱いと、不具合から追加するタスクだけである。
 * 読み戻した行の値が正しくなければ、行の番号を付けた例外を投げる。黙って行を飛ばさない。
 */
export interface AuditDefectStore {
  /** すべての不具合を、扱いによらず、新しい順に返す。削除の印を付けた監査の不具合も含める。 */
  list(): readonly AuditDefect[];

  /**
   * 不具合1件を返す。
   *
   * @param number 不具合の番号。
   * @returns なければ undefined。
   */
  find(number: number): AuditDefect | undefined;

  /**
   * 不具合の扱いを変える。人の選びだけが呼ぶ。追加したタスクは変えない。
   *
   * @param input `number` は不具合の番号。`treatment` は新しい扱い。
   * @returns その番号の不具合があれば true。なければ、何も書かず false。
   */
  setTreatment(input: {
    readonly number: number;
    readonly treatment: AuditProposalTreatment;
  }): boolean;

  /**
   * 不具合の扱いを `accepted` にして、タスクを追加し、結ぶ。1つのトランザクションで書く。
   *
   * 続けて送っても、タスクは1つだけになる。生きているタスクがもうあれば、追加しない。
   *
   * @param input `item` は追加するタスク(状態と入口は決めてある)。`number` は不具合の番号。
   */
  acceptWithWorkItem(input: {
    readonly item: NewWorkItem;
    readonly number: number;
  }): AcceptDefectResult;
}
