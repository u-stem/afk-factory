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
import type { RunResult } from "@/server/domain/run";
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

/**
 * 進行中、一時停止、失敗の作業項目を、利用者の操作で中止にするユースケースを作る。
 *
 * 進行中と一時停止の項目は、作業項目、履歴、実行、片付けの予定を1つのトランザクションで書いてから、動いている流れを止める。
 * worktree、ブランチ、セッションは残す。「元に戻す」で一時停止に戻し、続きから再開できるようにするため。
 * worktree とブランチは、中止から 30 日後に片付ける予定にする。やり直せば、その時に片付ける。
 * 失敗の項目は、作業項目だけを中止にする。終わっていない項目の一覧から外すため。
 * push と PR の作成の途中と、失敗を書いている途中(止められない区間)は、中止にしない。
 * 止められるかを確かめてから止めるまで、await を挟まない。流れが間に失敗を書き始めないようにするため。
 *
 * @param deps 作業項目と実行の保存先、実行の流れの止め方、時刻の ports。
 * @returns 中止にしたら成功を、項目がないか消してあれば `not_found` を、中止できない状態なら `not_cancelable` を返す関数。
 */
export function createCancelWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "finish">;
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
    if (
      !deps.workItems.finish(
        id,
        item.status,
        "canceled",
        cancelChange(run, deps.clock.now()),
      )
    ) {
      return { ok: false, reason: "not_cancelable" };
    }
    // 流れのない実行(一時停止と失敗)では、何もしない。
    deps.control.stop(run.id);
    return { ok: true };
  };
}
