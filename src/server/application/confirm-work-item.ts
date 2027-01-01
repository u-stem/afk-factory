import type { Clock } from "@/server/application/ports/clock";
import type { PostMergeWatchStore } from "@/server/application/ports/post-merge-watch-store";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import { judgeConfirm } from "@/server/domain/investigation";
import { postMergeProblemOf } from "@/server/domain/post-merge";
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
  input: {
    readonly runId: string;
    /** 完了にした入口。状態の履歴に残す。 */
    readonly entry: DecisionEntry;
  },
) => ConfirmWorkItemResult;

/**
 * 確認待ちの調査とレビューの結果と、マージのコミットの CI を待つ実装のタスクを、人が完了にするユースケースを作る。
 *
 * 実装のタスクは、CI が失敗したか、終わらないまま長さが過ぎたときだけ、完了にできる(`postMergeProblemOf`)。CI が決まれば、ファクトリーが完了にするので、待つ間は、人は押せない。
 * 人が見た実行(`runId`)は、PR を作った最新の実行である。
 * 人が見た実行の ID(`runId`)を受け取り、最新の実行と違えば、何も書かずに `run_changed` を返す。
 * やり直した後の新しい結果を、古い画面や繰り返した呼び出しが、読まないまま完了にしないため。
 * 完了にしてよい条件は、`judgeConfirm` にある。
 * 読み直しから書き込みまで、await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 * 履歴の行は、人(`human`)が理由 `confirmed` で移したものとして残す。
 *
 * @param deps タスクと実行の保存先、マージの後の CI の記録の保存先、時刻の ports。
 * @returns タスクがなければ `not_found` を、完了にしてよいタスクでなければ `not_confirmable` を、人が見た実行が最新でなければ `run_changed` を、書く直前に状態が変わっていれば `conflict` を、完了にしたら成功を返す関数。
 */
export function createConfirmWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "finish">;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly postMerge: Pick<PostMergeWatchStore, "findRecord">;
  readonly clock: Clock;
}): ConfirmWorkItem {
  return (id, input) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const now = deps.clock.now();
    const record = deps.postMerge.findRecord(id);
    const judged = judgeConfirm({
      item,
      latestRun: latestImplementationRun(deps.runs.listByWorkItem(id)),
      postMergeProblem:
        record === null
          ? null
          : postMergeProblemOf(
              { status: item.status, ci: record.ci, mergedAt: record.mergedAt },
              now,
            ),
      seenRunId: input.runId,
    });
    if (!judged.ok) return judged;
    return deps.workItems.finish(id, item.status, "done", {
      at: now,
      actor: "human",
      reason: "confirmed",
      runId: judged.runId,
      entry: input.entry,
    })
      ? { ok: true }
      : { ok: false, reason: "conflict" };
  };
}
