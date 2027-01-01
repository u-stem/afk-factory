import {
  findDocument,
  redoneDocumentOf,
} from "@/server/application/gate-document-records";
import type { Clock } from "@/server/application/ports/clock";
import type { GateRedoRepository } from "@/server/application/ports/gate-redo-repository";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { MockupRevisionRepository } from "@/server/application/ports/mockup-revision-repository";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import type {
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import { workTreePath } from "@/server/application/run-paths";
import { GATE_DOCUMENTS } from "@/server/domain/gate-document";
import { openRevisionOf } from "@/server/domain/mockup-revision";
import {
  finishedPreparing,
  latestImplementationRun,
  type PauseReason,
  type RunResult,
  workTreeOwnerId,
} from "@/server/domain/run";
import type { WorkItemStatus } from "@/server/domain/work-item";

type UncancelFailure = {
  readonly ok: false;
  readonly reason: "not_found" | "not_undoable";
};

type UncancelWorkItemResult = { readonly ok: true } | UncancelFailure;

/** 読んで決めた戻し先。作業のフォルダを確かめる前と後で読み比べ、同じときだけ書く。 */
type Plan = {
  readonly runId: string;
  /** 作業のフォルダを持つ実行の ID。 */
  readonly owner: string;
  readonly to: "failed" | "awaiting_input" | "awaiting_children" | "paused";
  /** 作業のフォルダがあるかの確かめが要るか。 */
  readonly needsWorktree: boolean;
  /** 始まるのを待つ状態に戻すときの、一時停止の理由。 */
  readonly waitingFor: PauseReason | undefined;
  /** 履歴の最後の行の、移る前の状態。戻し先を決める。 */
  readonly lastFrom: WorkItemStatus | undefined;
};

function samePlan(a: Plan, b: Plan): boolean {
  // タスクを足したときに、比べ忘れると型検査で落ちるように、`Plan` のキーをすべて並べる。
  const same: Record<keyof Plan, boolean> = {
    runId: a.runId === b.runId,
    owner: a.owner === b.owner,
    to: a.to === b.to,
    needsWorktree: a.needsWorktree === b.needsWorktree,
    waitingFor: a.waitingFor === b.waitingFor,
    lastFrom: a.lastFrom === b.lastFrom,
  };
  return Object.values(same).every(Boolean);
}

// 中止の前の状態を、最新の実行の結果と、状態の履歴の最後の行から決める。戻せない中止なら undefined。
function destinationOf(
  result: RunResult,
  last: ReturnType<WorkItemRepository["lastStatusChange"]>,
): Plan["to"] | undefined {
  if (last?.reason === "pr_closed" || last?.reason === "pr_taken") {
    return undefined;
  }
  // 親の実行は、サブタスクに分けたときに成功で終えてある。PR を閉じての中止の実行も成功なので、中止の前の状態で見分ける。
  if (last?.from === "awaiting_children") return "awaiting_children";
  // 失敗の実行は、失敗から中止したタスクと、入力待ちから中止したタスクの両方にある。
  if (result === "failed") {
    return last?.from === "awaiting_input" ? "awaiting_input" : "failed";
  }
  return result === "canceled" ? "paused" : undefined;
}

export type UncancelWorkItem = (id: string) => Promise<UncancelWorkItemResult>;

/**
 * 利用者が中止したタスクを、中止の前の状態に戻すユースケースを作る。
 *
 * 画面の「元に戻す」が呼ぶ。
 * 進行中か一時停止から中止したタスク(今の実行が中止)は、利用者の一時停止に戻す。利用者が「再開」を押せば、続きから進む。
 * 要件か設計のやり直しで足した実行が、始まる前に中止されたときだけは、始まるのを待つ状態(`requirements_redo`、`design_redo`)に戻す。「再開」を押さなくても、枠が空いたら始まる。
 * 画面のモックアップの直しを頼んだ実行が、直しを始める前に中止されたときも、始まるのを待つ状態(`mockup_redo`)に戻す。
 * CI のファイルの変更で止めた実行の中止も、利用者の一時停止に戻す。「再開」は出る。再開した後に push するかは、push の前の確かめが、設定で改めて決める。
 * 止めたことと承認したことの記録(`held_sha` など)は残す。
 * そのときは、実行を一時停止に戻し、片付けの予定を、同じトランザクションで消す。
 * 片付けが予定を取り出した後と、worktree がもうないときは、戻さない。再開できない一時停止を作らないため。
 * 失敗から中止したタスク(今の実行が失敗)は、失敗に戻す。
 * 入力待ちから中止したタスク(今の実行が失敗で、履歴の最後の行が入力待ちからの中止)は、入力待ちに戻す。片付けの予定を、同じトランザクションで消す。
 * 作業のフォルダがもうないときと、予定がないときは、戻さない。続きを始められない入力待ちを作らないため。
 * サブタスクの完了待ちから中止した親(今の実行が成功で、履歴の最後の行がサブタスクの完了待ちからの中止)は、サブタスクの完了待ちに戻す。サブタスクは中止で変わらず、親の作業のフォルダは使わないので、確かめない。中止の間にサブタスクがすべて完了していれば、保存先が、続けて親を完了にする。
 * 続きの実行の中止も、同じく一時停止に戻す。作業のフォルダは、連なりの最初の実行(`workTreeOwnerId`)のものである。
 * 作業のフォルダを確かめて待つ間に、タスクが動いて中止に戻ることがある。待った後に、最新の実行と履歴の最後の行を読み直し、戻し先が変わっていたら戻さない。
 * PR を閉じての中止は、戻さない。
 * レビューの準備が、PR が閉じられているのを見つけた中止も、戻さない(履歴の最後の行の理由が `pr_closed`)。新しいタスクが同じ PR をレビューしていて中止にしたタスクも、同じである(`pr_taken`)。戻しても、再開が同じ中止を繰り返すだけであるため。「やり直す」が戻る道である。
 *
 * @param deps タスクと実行の保存先、git の ports、実行の場所の置き場、時刻の ports。
 * @returns 戻したら成功を、タスクがないか消してあれば `not_found` を、戻せなければ `not_undoable` を返す関数。
 */
export function createUncancelWorkItem(deps: {
  readonly workItems: Pick<
    WorkItemRepository,
    "findById" | "setStatus" | "lastStatusChange"
  >;
  readonly runs: Pick<RunRepository, "listByWorkItem">;
  readonly runDesigns: Pick<RunDesignRepository, "findByRun">;
  readonly runRequirements: Pick<RunRequirementsRepository, "findByRun">;
  readonly designRedos: Pick<GateRedoRepository, "findByRun">;
  readonly requirementsRedos: Pick<GateRedoRepository, "findByRun">;
  readonly mockupRevisions: Pick<MockupRevisionRepository, "listByRun">;
  readonly git: Pick<GitWorkspace, "hasWorktree">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
}): UncancelWorkItem {
  // 頼まれた見本の直しが、始まる前に中止されたか。
  // 直しを頼むと、止めた時刻も頼んだ時刻になる(`redoMockup`)。始まってから止めた実行は、時刻が違うので、利用者の一時停止に戻す。
  function waitsForMockup(run: Pick<Run, "id" | "pausedAt">): boolean {
    const open = openRevisionOf(deps.mockupRevisions.listByRun(run.id));
    return (
      open !== undefined &&
      open.requestedAt.getTime() === run.pausedAt?.getTime()
    );
  }

  // 始まるのを待つ状態に戻すときの、一時停止の理由。利用者の一時停止に戻すときは undefined。
  // 要件か設計のやり直しで足した実行が、始まる前に中止されたときは、始まるのを待つ状態に戻す。
  // 人は、やり直しを頼んだ後で、再開を押していない。利用者の一時停止に戻すと、押さずには、文書を書き直さないため。
  // 始まる前とは、その文書がなく、中止の前の状態が一時停止であること。動き出して中止した実行は、利用者の一時停止に戻す。
  function waitingReasonOf(
    run: Pick<Run, "id" | "pausedAt">,
    lastFrom: Plan["lastFrom"],
  ): PauseReason | undefined {
    const redone = redoneDocumentOf(deps, run.id);
    if (
      redone !== undefined &&
      findDocument(deps, redone, run.id) === undefined &&
      lastFrom === "paused"
    ) {
      return GATE_DOCUMENTS[redone].redoReason;
    }
    return waitsForMockup(run) ? "mockup_redo" : undefined;
  }

  // タスク、最新の実行、履歴の最後の行を読み、戻し先を決める。読むだけで、書かない。
  function decide(
    id: string,
  ): { readonly ok: true; readonly plan: Plan } | UncancelFailure {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    // 中止を戻せるかは、PR を作る側の最新の実行で決まる。修正の実行は、確認待ちの PR を直すだけで、中止の後の状態を決めない。
    const run = latestImplementationRun(deps.runs.listByWorkItem(id));
    if (item.status !== "canceled" || run === undefined) {
      return { ok: false, reason: "not_undoable" };
    }
    const last = deps.workItems.lastStatusChange(id);
    const to = destinationOf(run.result, last);
    if (to === undefined) return { ok: false, reason: "not_undoable" };
    return {
      ok: true,
      plan: {
        runId: run.id,
        owner: workTreeOwnerId(run),
        to,
        // 入力待ちは、作業のフォルダを残して人の補足を待つ。フォルダがなければ、続きを始められないので、戻さない。
        // 準備を終えていない実行は、再開で準備からやり直すので、worktree が要らない。
        needsWorktree:
          to === "awaiting_input" ||
          (to === "paused" && finishedPreparing(run)),
        waitingFor:
          to === "paused" ? waitingReasonOf(run, last?.from) : undefined,
        lastFrom: last?.from,
      },
    };
  }

  return async (id) => {
    const first = decide(id);
    if (!first.ok) return first;
    const plan = first.plan;
    if (plan.needsWorktree) {
      // 確かめた後に片付けが予定を取り出しても、下の書き込みが予定のないことに気づいて断る。
      if (!(await deps.git.hasWorktree(workTreePath(deps.dirs, plan.owner)))) {
        return { ok: false, reason: "not_undoable" };
      }
      // 待つ間に、タスクが動いて、また中止に戻ることがある。その間に、最新の実行も履歴の最後の行も変わりうる。
      // 書き込みの守りは、タスクの状態と片付けの予定だけで、予定の鍵は連なりの最初の実行なので、続きの実行の中止でも同じ予定がまた書かれる。
      // そのため、読み直して、待つ前に決めた戻し先と同じときだけ書く。読み直しから書くまでは await を挟まない。
      const again = decide(id);
      if (!again.ok || !samePlan(plan, again.plan)) {
        return { ok: false, reason: "not_undoable" };
      }
    }
    const change: StatusChange = {
      at: deps.clock.now(),
      actor: "human",
      reason: "undo_cancel",
      runId: plan.runId,
    };
    if (plan.to === "failed" || plan.to === "awaiting_children") {
      return deps.workItems.setStatus(id, "canceled", plan.to, change)
        ? { ok: true }
        : { ok: false, reason: "not_undoable" };
    }
    // 中止が書いた片付けの予定を、同じトランザクションで消す。
    // 入力待ちは、答えを中止のときに消してあるので、押さずに続きが始まらない。
    if (plan.to === "awaiting_input") {
      return deps.workItems.setStatus(id, "canceled", "awaiting_input", {
        ...change,
        cleanup: { kind: "forget", runId: plan.owner },
      })
        ? { ok: true }
        : { ok: false, reason: "not_undoable" };
    }
    const { waitingFor } = plan;
    // 一時停止の時刻は、中止が書いた止めた時刻のまま残す。
    // 利用の上限の一時停止も、利用者の一時停止に戻す。解除の時刻で自分から再開しないため。
    // 中止が残した解除の時刻(`resumeAt`)は消さない。解除まで、着手を控え続けるため。
    return deps.workItems.setStatus(id, "canceled", "paused", {
      ...change,
      run: {
        result: "paused",
        finishedAt: null,
        pauseReason: waitingFor ?? "user",
        ...(waitingFor === undefined ? {} : { resumeRequestedAt: change.at }),
      },
      cleanup: { kind: "forget", runId: plan.owner },
    })
      ? { ok: true }
      : { ok: false, reason: "not_undoable" };
  };
}
