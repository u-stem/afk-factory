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
import {
  isRevision,
  type RunResult,
  workTreeOwnerId,
} from "@/server/domain/run";
import type { WorkItemStatus } from "@/server/domain/work-item";

type CancelWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "not_cancelable" };

/**
 * 中止を求めた入口。
 *
 * 結果の確認と回答を任せていない間は、MCP の入口は、入力待ちのタスクを中止できない。人が読んでいない止まりを、呼んだ Claude が片付け、
 * 入力待ちの数で着手を控える上限(PR の確認待ちの上限)を、人が読まないまま空けられないようにするため。
 * 任せる間は、止まりを読んでやめると決めることも、任せた判断に含まれるので、中止できる。
 */
type CancelEntry = "human" | "mcp";

export type CancelWorkItem = (
  id: string,
  entry: CancelEntry,
) => CancelWorkItemResult;

// 進行中、一時停止、入力待ち、失敗のタスクで、今の実行が同じ状態にあるときだけ中止できる。
// 入力待ちのタスクの実行は、止まって失敗で終わっている。
// サブタスクの完了待ちのタスクは、設計の実行を成功で終えてある。
// 確認待ちのタスクは、ここでは中止にしない。PR を閉じて中止にする操作(`createCloseAndCancelWorkItem`)が受け持つ。
function isCancelable(status: WorkItemStatus, result: RunResult): boolean {
  return (
    (status === "running" && result === "running") ||
    (status === "paused" && result === "paused") ||
    (status === "awaiting_input" && result === "failed") ||
    (status === "failed" && result === "failed") ||
    (status === "awaiting_children" && result === "succeeded")
  );
}

// MCP の入口が、中止できないタスクか。理由は `CancelEntry` にある。
function isKeptFromMcp(
  entry: CancelEntry,
  status: WorkItemStatus,
  resultAnswersDelegated: () => boolean,
): boolean {
  return (
    entry === "mcp" && status === "awaiting_input" && !resultAnswersDelegated()
  );
}

// 中止の記録。進行中と一時停止の実行は、同じトランザクションで中止にし、設定の日数の後の片付けを予定する。
// 入力待ちの実行は、止まって失敗で終えてあるので、実行には触れず、片付けだけを予定する。作業のフォルダを残してあるため。
// 片付けの予定は、作業のフォルダを持つ実行(続きの実行なら連なりの最初の実行)の ID で書く。
// 入力待ちの答えは消す。「元に戻す」の後に、押さずに続きが始まらないようにするため。
// 失敗の実行は、失敗の後始末で worktree を片付けてあるので、実行にも片付けにも触れない。
function cancelChange(
  status: WorkItemStatus,
  run: Run,
  now: Date,
): StatusChange {
  const change: StatusChange = {
    at: now,
    actor: "human",
    reason: "cancel",
    runId: run.id,
    // 並んでいる修正依頼は、完了と中止のタスクでは始められない。取り下げて、取り下げ済みにそろえる。
    withdrawRequests: true,
  };
  if (status === "awaiting_input") {
    return {
      ...change,
      inputRequests: "unanswer",
      cleanup: scheduledCleanup(run, now),
    };
  }
  // サブタスクの完了待ちの親の実行は、サブタスクに分けたときに成功で終え、作業のフォルダも片付けてある。サブタスクには触れない。
  if (run.result === "failed" || status === "awaiting_children") return change;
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
    cleanup: scheduledCleanup(run, now),
  };
}

// 中止から設定の日数(`canceledWorkDays`)の後に、作業のフォルダとブランチを片付ける予定。
function scheduledCleanup(run: Run, now: Date) {
  return {
    kind: "schedule",
    cleanup: {
      runId: workTreeOwnerId(run),
      repository: run.repository,
      branch: run.branch,
      removeRunFolder: false,
      dueAtMs: now.getTime(),
      afterCancel: true,
    },
  } as const;
}

// 修正の実行の中止の記録。修正の実行を中止しても、タスクは確認待ちへ戻る。開いた PR は残るので、中止にしない。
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
 * 進行中、一時停止、失敗のタスクを、利用者の操作で中止にするユースケースを作る。
 *
 * 進行中と一時停止のタスクは、タスク、履歴、実行、片付けの予定を1つのトランザクションで書いてから、動いている流れを止める。
 * worktree、ブランチ、セッションは残す。「元に戻す」で一時停止に戻し、続きから再開できるようにするため。
 * worktree とブランチは、中止から設定の日数の後に片付ける予定にする。やり直せば、その時に片付ける。
 * 入力待ちのタスクは、タスクと履歴と片付けの予定を書く。実行は、止まって失敗で終えたままにする。止まりの答えは消す。
 * 失敗のタスクは、タスクだけを中止にする。終わっていないタスクの一覧から外すため。
 * サブタスクの完了待ちのタスクも、タスクだけを中止にする。サブタスクは、そのまま残る。
 * 片付けの予定は、作業のフォルダを持つ実行の ID で書く。続きの実行なら、連なりの最初の実行の ID になる。
 * 結果の確認と回答を任せていない間(`resultAnswersDelegated`)は、MCP の入口は、入力待ちのタスクを中止できず、`not_cancelable` を返す。
 * 修正の実行(確認待ちの PR を直している実行)を中止すると、実行を中止にし、タスクは確認待ちへ戻す。開いた PR と worktree は残し、片付けの予定は足さない。
 * push と PR の作成の途中と、失敗を書いている途中(止められない区間)は、中止にしない。
 * 止められるかを確かめてから止めるまで、await を挟まない。流れが間に失敗を書き始めないようにするため。
 *
 * @param deps タスクと実行の保存先、実行の流れの止め方、時刻の ports、確認と回答を任せるかを読む関数。
 * @returns 中止にしたら成功を、タスクがないか消してあれば `not_found` を、中止できない状態か、任せていない MCP の入口で入力待ちなら `not_cancelable` を返す関数。
 */
export function createCancelWorkItem(deps: {
  readonly workItems: Pick<
    WorkItemRepository,
    "findById" | "finish" | "setStatus"
  >;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly control: Pick<RunControl, "canStop" | "stop">;
  readonly clock: Clock;
  /** 結果の確認と回答を、MCP の入口に任せているか。入力待ちのタスクを、その入口が中止できるかを決める。 */
  readonly resultAnswersDelegated: () => boolean;
}): CancelWorkItem {
  return (id, entry) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const [run] = deps.runs.listByWorkItem(id);
    if (
      run === undefined ||
      !isCancelable(item.status, run.result) ||
      isKeptFromMcp(entry, item.status, deps.resultAnswersDelegated) ||
      !deps.control.canStop(run.id)
    ) {
      return { ok: false, reason: "not_cancelable" };
    }
    // 修正の実行は、失敗すると確認待ちへ戻り、入力待ちにもならない。進行中と一時停止のほかは、取りえない。
    if (
      isRevision(run) &&
      item.status !== "running" &&
      item.status !== "paused"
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
          cancelChange(item.status, run, now),
        );
    if (!canceled) return { ok: false, reason: "not_cancelable" };
    // 流れのない実行(一時停止と失敗)では、何もしない。
    deps.control.stop(run.id);
    return { ok: true };
  };
}
