import type { Clock } from "@/server/application/ports/clock";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { judgeConfirm } from "@/server/domain/investigation";
import { latestImplementationRun } from "@/server/domain/run";

type ConfirmWorkItemResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        "not_found" | "not_confirmable" | "run_changed" | "conflict";
    };

export type ConfirmWorkItem = (
  id: string,
  input: { readonly runId: string },
) => ConfirmWorkItemResult;

/**
 * 結果確認待ちの調査を、人が完了にするユースケースを作る。
 *
 * 人が見た実行の ID(`runId`)を受け取り、最新の実行と違えば、何も書かずに `run_changed` を返す。
 * やり直した後の新しい結果を、古い画面や繰り返した呼び出しが、読まないまま完了にしないため。
 * 完了にしてよい条件は、`judgeConfirm` にある。
 * 読み直しから書き込みまで、await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 * 履歴の行は、人(`human`)が理由 `confirmed` で移したものとして残す。
 *
 * @param deps 作業項目と実行の保存先、時刻の ports。
 * @returns 項目がなければ `not_found` を、完了にしてよい項目でなければ `not_confirmable` を、人が見た実行が最新でなければ `run_changed` を、書く直前に状態が変わっていれば `conflict` を、完了にしたら成功を返す関数。
 */
export function createConfirmWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "finish">;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly clock: Clock;
}): ConfirmWorkItem {
  return (id, input) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const judged = judgeConfirm({
      item,
      latestRun: latestImplementationRun(deps.runs.listByWorkItem(id)),
      seenRunId: input.runId,
    });
    if (!judged.ok) return judged;
    return deps.workItems.finish(id, "reported", "done", {
      at: deps.clock.now(),
      actor: "human",
      reason: "confirmed",
      runId: judged.runId,
    })
      ? { ok: true }
      : { ok: false, reason: "conflict" };
  };
}
