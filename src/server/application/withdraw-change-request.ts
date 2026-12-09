import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

type WithdrawChangeRequestResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "not_withdrawable" };

export type WithdrawChangeRequest = (
  workItemId: string,
) => WithdrawChangeRequestResult;

/**
 * 並んでいる修正依頼を、人が取り下げるユースケースを作る。
 *
 * 取り下げられるのは、実行を始めていない依頼だけである。
 * 取り下げた依頼は消さず、取り下げた時刻を書く。
 *
 * @param deps 作業項目と修正依頼の保存先と、時刻の ports。
 * @returns 項目がないか消してあれば `not_found` を、取り下げる依頼がなければ `not_withdrawable` を、取り下げたら成功を返す関数。
 */
export function createWithdrawChangeRequest(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly changeRequests: Pick<ChangeRequestRepository, "withdrawQueued">;
  readonly clock: Clock;
}): WithdrawChangeRequest {
  return (workItemId) => {
    if (deps.workItems.findById(workItemId) === undefined) {
      return { ok: false, reason: "not_found" };
    }
    // 確かめと書き込みは、保存先の1つの文で行う。画面が見せた後に実行を始めた依頼は、取り下げられない。
    return deps.changeRequests.withdrawQueued(workItemId, deps.clock.now())
      ? { ok: true }
      : { ok: false, reason: "not_withdrawable" };
  };
}
