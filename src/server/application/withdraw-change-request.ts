import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { isDelegatedOnly } from "@/server/domain/change-request";
import type { DecisionEntry } from "@/server/domain/decision-entry";

type WithdrawChangeRequestResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "not_withdrawable" };

export type WithdrawChangeRequest = (
  workItemId: string,
  entry: DecisionEntry,
) => WithdrawChangeRequestResult;

/**
 * 並んでいる修正依頼を取り下げるユースケースを作る。
 *
 * 取り下げられるのは、実行を始めていない依頼だけである。
 * 取り下げた依頼は消さず、取り下げた時刻を書く。
 * MCP の入口(`entry` が `mcp`)が取り下げられるのは、MCP からの中身だけでできた依頼である。人や GitHub やファクトリーの中身が1件でもあれば、`not_withdrawable` を返す。
 *
 * @param deps タスクと修正依頼の保存先と、時刻の ports。
 * @returns タスクがないか消してあれば `not_found` を、取り下げる依頼がなければ `not_withdrawable` を、取り下げたら成功を返す関数。
 */
export function createWithdrawChangeRequest(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    "findQueued" | "withdrawQueued"
  >;
  readonly clock: Clock;
}): WithdrawChangeRequest {
  function queuedEntriesOf(workItemId: string) {
    return deps.changeRequests.findQueued(workItemId)?.entries ?? [];
  }

  return (workItemId, entry) => {
    if (deps.workItems.findById(workItemId) === undefined) {
      return { ok: false, reason: "not_found" };
    }
    // 確かめから書くまでに、await を挟まない。保存先は同期なので、一続きになる。
    if (entry === "mcp" && !isDelegatedOnly(queuedEntriesOf(workItemId))) {
      return { ok: false, reason: "not_withdrawable" };
    }
    // 確かめと書き込みは、保存先の1つの文で行う。画面が見せた後に実行を始めた依頼は、取り下げられない。
    return deps.changeRequests.withdrawQueued(workItemId, deps.clock.now())
      ? { ok: true }
      : { ok: false, reason: "not_withdrawable" };
  };
}
