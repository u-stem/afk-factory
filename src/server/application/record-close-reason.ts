import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { CloseReason } from "@/server/domain/run";

export type RecordCloseReason = (
  workItemId: string,
  runId: string,
  input: { readonly closeReason: CloseReason },
) =>
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "conflict" };

const OK = { ok: true } as const;
const NOT_FOUND = { ok: false, reason: "not_found" } as const;
const CONFLICT = { ok: false, reason: "conflict" } as const;

/**
 * 人が選んだ、PR をマージせずに閉じた理由を、その実行に記録するユースケースを作る。
 *
 * 書けるのは、PR がマージされずに閉じられた実行だけである(`closedPullRequestRunIds`)。ほかの実行には `conflict` を返す。
 * 選び直しも受け、前の理由を書き換える。やり直した後の、前の実行の理由も書き換えられる。
 * 作業項目がないか削除の印があるか、実行がないかその作業項目の実行でなければ `not_found` を返す。
 * 確かめと書き込みの間に await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 *
 * @param deps 作業項目と実行の保存先。
 * @returns 作業項目と実行の ID、選んだ理由を受け取り、成功か理由を返す関数。
 */
export function createRecordCloseReason(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<
    RunRepository,
    "findById" | "closedPullRequestRunIds" | "update"
  >;
}): RecordCloseReason {
  return (workItemId, runId, input) => {
    if (deps.workItems.findById(workItemId) === undefined) return NOT_FOUND;
    if (deps.runs.findById(runId)?.workItemId !== workItemId) return NOT_FOUND;
    if (!deps.runs.closedPullRequestRunIds(workItemId).has(runId)) {
      return CONFLICT;
    }
    deps.runs.update(runId, { closeReason: input.closeReason });
    return OK;
  };
}
