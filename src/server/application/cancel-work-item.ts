import type { Clock } from "@/server/application/ports/clock";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type {
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import type { RunControl } from "@/server/application/run-control";
import { canceledCleanupDueMs } from "@/server/domain/retention";
import { isRevision, type RunResult } from "@/server/domain/run";
import type { WorkItemStatus } from "@/server/domain/work-item";

type CancelWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "not_cancelable" };

export type CancelWorkItem = (id: string) => CancelWorkItemResult;

// 進行中、一時停止、失敗の項目で、今の実行が同じ状態にあるときだけ中止できる。
// 確認待ちの項目は、GitHub で PR を閉じたときだけ中止になる。
function isCancelable(status: WorkItemStatus, result: RunResult): boolean {
  return (
    (status === "running" && result === "running") ||
    (status === "paused" && result === "paused") ||
    (status === "failed" && result === "failed")
  );
}

// 中止の記録。進行中と一時停止の実行は、同じトランザクションで中止にし、30 日後の片付けを予定する。
// 失敗の実行は、失敗の後始末で worktree を片付けてあるので、実行にも片付けにも触れない。
function cancelChange(run: Run, now: Date): StatusChange {
  const change: StatusChange = {
    at: now,
    actor: "human",
    reason: "cancel",
    runId: run.id,
    // 並んでいる修正依頼は、完了と中止の項目では始められない。取り下げて、取り下げ済みにそろえる。
    withdrawRequests: true,
  };
  if (run.result === "failed") return change;
  return {
    ...change,
    run: {
      result: "canceled",
      finishedAt: now,
      // 止めた時刻を残す。中止を元に戻したときの、一時停止の時刻にするため。
      pausedAt: run.pausedAt ?? now,
      pauseReason: null,
      // 利用の上限の解除の時刻(`resumeAt`)は消さない。中止を元に戻した後も、解除まで着手を控えるため(`usageLimitEndsMs`)。
      // 「再開」を押してあっても、その願いは中止で消す。元に戻した後に、押さずに再開しないため。
      resumeRequestedAt: null,
    },
    cleanup: {
      kind: "schedule",
      cleanup: {
        runId: run.id,
        repository: run.repository,
        branch: run.branch,
        removeRunFolder: false,
        dueAtMs: canceledCleanupDueMs(now),
      },
    },
  };
}

// 修正の実行の中止の記録。修正の実行を中止しても、作業項目は確認待ちへ戻る。開いた PR は残るので、中止にしない。
// 作業のフォルダは PR を作った実行のもので、片付けの予定は足さない。元に戻す操作もない。
function revisionCancelChange(run: Run, now: Date): StatusChange {
  return {
    at: now,
    actor: "human",
    reason: "cancel",
    runId: run.id,
    run: {
      result: "canceled",
      finishedAt: now,
      pauseReason: null,
      pausedAt: null,
      resumeAt: null,
      resumeRequestedAt: null,
    },
  };
}

/**
 * 進行中、一時停止、失敗の作業項目を、利用者の操作で中止にするユースケースを作る。
 *
 * 進行中と一時停止の項目は、作業項目、履歴、実行、片付けの予定を1つのトランザクションで書いてから、動いている流れを止める。
 * worktree、ブランチ、セッションは残す。「元に戻す」で一時停止に戻し、続きから再開できるようにするため。
 * worktree とブランチは、中止から 30 日後に片付ける予定にする。やり直せば、その時に片付ける。
 * 失敗の項目は、作業項目だけを中止にする。終わっていない項目の一覧から外すため。
 * 修正の実行(確認待ちの PR を直している実行)を中止すると、実行を中止にし、作業項目は確認待ちへ戻す。開いた PR と worktree は残し、片付けの予定は足さない。
 * push と PR の作成の途中と、失敗を書いている途中(止められない区間)は、中止にしない。
 * 止められるかを確かめてから止めるまで、await を挟まない。流れが間に失敗を書き始めないようにするため。
 *
 * @param deps 作業項目と実行の保存先、実行の流れの止め方、時刻の ports。
 * @returns 中止にしたら成功を、項目がないか消してあれば `not_found` を、中止できない状態なら `not_cancelable` を返す関数。
 */
export function createCancelWorkItem(deps: {
  readonly workItems: Pick<
    WorkItemRepository,
    "findById" | "finish" | "setStatus"
  >;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly control: Pick<RunControl, "canStop" | "stop">;
  readonly clock: Clock;
}): CancelWorkItem {
  return (id) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const [run] = deps.runs.listByWorkItem(id);
    if (
      run === undefined ||
      !isCancelable(item.status, run.result) ||
      !deps.control.canStop(run.id)
    ) {
      return { ok: false, reason: "not_cancelable" };
    }
    const now = deps.clock.now();
    const canceled = isRevision(run)
      ? deps.workItems.setStatus(
          id,
          item.status,
          "in_review",
          revisionCancelChange(run, now),
        )
      : deps.workItems.finish(
          id,
          item.status,
          "canceled",
          cancelChange(run, now),
        );
    if (!canceled) return { ok: false, reason: "not_cancelable" };
    // 流れのない実行(一時停止と失敗)では、何もしない。
    deps.control.stop(run.id);
    return { ok: true };
  };
}
