import {
  findDocument,
  redosOf,
} from "@/server/application/gate-document-records";
import type { Clock } from "@/server/application/ports/clock";
import type { GateRedoRepository } from "@/server/application/ports/gate-redo-repository";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import type {
  StatusChange,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import { workTreePath } from "@/server/application/run-paths";
import {
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENTS,
} from "@/server/domain/gate-document";
import {
  finishedPreparing,
  latestImplementationRun,
  workTreeOwnerId,
} from "@/server/domain/run";

type UncancelWorkItemResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "not_undoable" };

export type UncancelWorkItem = (id: string) => Promise<UncancelWorkItemResult>;

/**
 * 利用者が中止した作業項目を、中止の前の状態に戻すユースケースを作る。
 *
 * 画面の「元に戻す」が呼ぶ。
 * 進行中か一時停止から中止した項目(今の実行が中止)は、利用者の一時停止に戻す。利用者が「再開」を押せば、続きから進む。
 * 要件か設計のやり直しで足した実行が、始まる前に中止されたときだけは、始まるのを待つ状態(`requirements_redo`、`design_redo`)に戻す。「再開」を押さなくても、枠が空いたら始まる。
 * CI のファイルの変更で止めた実行の中止も、利用者の一時停止に戻す。「再開」は出る。再開した後に push するかは、push の前の確かめが、設定で改めて決める。
 * 止めたことと承認したことの記録(`held_sha` など)は残す。
 * そのときは、実行を一時停止に戻し、片付けの予定を、同じトランザクションで消す。
 * 片付けが予定を取り出した後と、worktree がもうないときは、戻さない。再開できない一時停止を作らないため。
 * 失敗から中止した項目(今の実行が失敗)は、失敗に戻す。
 * 入力待ちから中止した項目(今の実行が失敗で、履歴の最後の行が入力待ちからの中止)は、入力待ちに戻す。片付けの予定を、同じトランザクションで消す。
 * 作業のフォルダがもうないときと、予定がないときは、戻さない。続きを始められない入力待ちを作らないため。
 * 続きの実行の中止も、同じく一時停止に戻す。作業のフォルダは、連なりの最初の実行(`workTreeOwnerId`)のものである。
 * PR を閉じての中止は、実行が成功のままなので戻さない。
 * レビューの準備が、PR が閉じられているのを見つけた中止も、戻さない(履歴の最後の行の理由が `pr_closed`)。新しい項目が同じ PR をレビューしていて中止にした項目も、同じである(`pr_taken`)。戻しても、再開が同じ中止を繰り返すだけであるため。「やり直す」が戻る道である。
 *
 * @param deps 作業項目と実行の保存先、git の ports、実行の場所の置き場、時刻の ports。
 * @returns 戻したら成功を、項目がないか消してあれば `not_found` を、戻せなければ `not_undoable` を返す関数。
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
  readonly git: Pick<GitWorkspace, "hasWorktree">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
}): UncancelWorkItem {
  return async (id) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    // 中止を戻せるかは、PR を作る側の最新の実行で決まる。修正の実行は、確認待ちの PR を直すだけで、中止の後の状態を決めない。
    const run = latestImplementationRun(deps.runs.listByWorkItem(id));
    if (
      item.status !== "canceled" ||
      run === undefined ||
      (run.result !== "canceled" && run.result !== "failed")
    ) {
      return { ok: false, reason: "not_undoable" };
    }
    const lastChange = deps.workItems.lastStatusChange(id);
    const last = lastChange?.reason;
    if (last === "pr_closed" || last === "pr_taken") {
      return { ok: false, reason: "not_undoable" };
    }
    const change: StatusChange = {
      at: deps.clock.now(),
      actor: "human",
      reason: "undo_cancel",
      runId: run.id,
    };
    const owner = workTreeOwnerId(run);
    // 失敗の実行は、失敗から中止した項目と、入力待ちから中止した項目の両方にある。戻す先は、状態の履歴の最後の行(中止の前の状態)で決める。
    if (run.result === "failed") {
      if (lastChange?.from !== "awaiting_input") {
        return deps.workItems.setStatus(id, "canceled", "failed", change)
          ? { ok: true }
          : { ok: false, reason: "not_undoable" };
      }
      // 入力待ちは、作業のフォルダを残して人の補足を待つ。フォルダがなければ、続きを始められないので、戻さない。
      // 中止が書いた片付けの予定を、同じトランザクションで消す。答えは、中止のときに消してあるので、押さずに続きが始まらない。
      if (!(await deps.git.hasWorktree(workTreePath(deps.dirs, owner)))) {
        return { ok: false, reason: "not_undoable" };
      }
      return deps.workItems.setStatus(id, "canceled", "awaiting_input", {
        ...change,
        cleanup: { kind: "forget", runId: owner },
      })
        ? { ok: true }
        : { ok: false, reason: "not_undoable" };
    }
    // 確かめた後に片付けが予定を取り出しても、下の書き込みが予定のないことに気づいて断る。
    // 準備を終えていない実行は、再開で準備からやり直すので、worktree が要らない。
    if (
      finishedPreparing(run) &&
      !(await deps.git.hasWorktree(workTreePath(deps.dirs, owner)))
    ) {
      return { ok: false, reason: "not_undoable" };
    }
    // 要件か設計のやり直しで足した実行が、始まる前に中止されたときは、始まるのを待つ状態に戻す。
    // 人は、やり直しを頼んだ後で、再開を押していない。利用者の一時停止に戻すと、押さずには、文書を書き直さないため。
    // 始まる前とは、その文書がなく、中止の前の状態が一時停止であること。動き出して中止した実行は、利用者の一時停止に戻す。
    const redone = GATE_DOCUMENT_NAMES.find(
      (document) => redosOf(deps, document).findByRun(run.id) !== undefined,
    );
    const waitingFor =
      redone !== undefined &&
      findDocument(deps, redone, run.id) === undefined &&
      lastChange?.from === "paused"
        ? redone
        : undefined;
    // 一時停止の時刻は、中止が書いた止めた時刻のまま残す。
    // 利用の上限の一時停止も、利用者の一時停止に戻す。解除の時刻で自分から再開しないため。
    // 中止が残した解除の時刻(`resumeAt`)は消さない。解除まで、着手を控え続けるため。
    return deps.workItems.setStatus(id, "canceled", "paused", {
      ...change,
      run: {
        result: "paused",
        finishedAt: null,
        pauseReason:
          waitingFor === undefined
            ? "user"
            : GATE_DOCUMENTS[waitingFor].redoReason,
        ...(waitingFor === undefined ? {} : { resumeRequestedAt: change.at }),
      },
      cleanup: { kind: "forget", runId: owner },
    })
      ? { ok: true }
      : { ok: false, reason: "not_undoable" };
  };
}
