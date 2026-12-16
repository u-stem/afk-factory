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
  type GateDocument,
} from "@/server/domain/gate-document";
import {
  finishedPreparing,
  latestImplementationRun,
  workTreeOwnerId,
} from "@/server/domain/run";
import type { WorkItemStatus } from "@/server/domain/work-item";
import type { StatusChangeReason } from "@/server/domain/work-item-status";

type UncancelFailure = {
  readonly ok: false;
  readonly reason: "not_found" | "not_undoable";
};

type UncancelWorkItemResult = { readonly ok: true } | UncancelFailure;

/** 読んで決めた戻し先。作業のフォルダを確かめる前と後で読み比べ、同じときだけ書く。 */
type Plan = {
  readonly runId: string;
  readonly owner: string;
  readonly to: "failed" | "awaiting_input" | "paused";
  /** 作業のフォルダがあるかの確かめが要るか。 */
  readonly needsWorktree: boolean;
  /** 始まるのを待つ状態に戻すときの、やり直しの文書。 */
  readonly waitingFor: GateDocument | undefined;
  readonly lastFrom: WorkItemStatus | undefined;
  readonly lastReason: StatusChangeReason | undefined;
  readonly lastRunId: string | null | undefined;
};

function samePlan(a: Plan, b: Plan): boolean {
  return (
    a.runId === b.runId &&
    a.owner === b.owner &&
    a.to === b.to &&
    a.needsWorktree === b.needsWorktree &&
    a.waitingFor === b.waitingFor &&
    a.lastFrom === b.lastFrom &&
    a.lastReason === b.lastReason &&
    a.lastRunId === b.lastRunId
  );
}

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
 * 作業のフォルダを確かめて待つ間に、項目が動いて中止に戻ることがある。待った後に、最新の実行と履歴の最後の行を読み直し、戻し先が変わっていたら戻さない。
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
  // 項目、最新の実行、履歴の最後の行を読み、戻し先を決める。読むだけで、書かない。
  function decide(
    id: string,
  ): { readonly ok: true; readonly plan: Plan } | UncancelFailure {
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
    const owner = workTreeOwnerId(run);
    const base = {
      runId: run.id,
      owner,
      lastFrom: lastChange?.from,
      lastReason: last,
      lastRunId: lastChange?.runId,
    };
    // 失敗の実行は、失敗から中止した項目と、入力待ちから中止した項目の両方にある。戻す先は、状態の履歴の最後の行(中止の前の状態)で決める。
    if (run.result === "failed") {
      // 入力待ちは、作業のフォルダを残して人の補足を待つ。フォルダがなければ、続きを始められないので、戻さない。
      const awaiting = lastChange?.from === "awaiting_input";
      return {
        ok: true,
        plan: {
          ...base,
          to: awaiting ? "awaiting_input" : "failed",
          needsWorktree: awaiting,
          waitingFor: undefined,
        },
      };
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
    return {
      ok: true,
      plan: {
        ...base,
        to: "paused",
        // 準備を終えていない実行は、再開で準備からやり直すので、worktree が要らない。
        needsWorktree: finishedPreparing(run),
        waitingFor,
      },
    };
  }

  return async (id) => {
    const first = decide(id);
    if (!first.ok) return first;
    let plan = first.plan;
    if (plan.needsWorktree) {
      // 確かめた後に片付けが予定を取り出しても、下の書き込みが予定のないことに気づいて断る。
      if (!(await deps.git.hasWorktree(workTreePath(deps.dirs, plan.owner)))) {
        return { ok: false, reason: "not_undoable" };
      }
      // 待つ間に、項目が動いて、また中止に戻ることがある。その間に、最新の実行も履歴の最後の行も変わりうる。
      // 書き込みの守りは、項目の状態と片付けの予定だけで、予定の鍵は連なりの最初の実行なので、続きの実行の中止でも同じ予定がまた書かれる。
      // そのため、読み直して、待つ前に決めた戻し先と同じときだけ書く。読み直しから書くまでは await を挟まない。
      const again = decide(id);
      if (!again.ok || !samePlan(first.plan, again.plan)) {
        return { ok: false, reason: "not_undoable" };
      }
      plan = again.plan;
    }
    const change: StatusChange = {
      at: deps.clock.now(),
      actor: "human",
      reason: "undo_cancel",
      runId: plan.runId,
    };
    if (plan.to === "failed") {
      return deps.workItems.setStatus(id, "canceled", "failed", change)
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
        pauseReason:
          waitingFor === undefined
            ? "user"
            : GATE_DOCUMENTS[waitingFor].redoReason,
        ...(waitingFor === undefined ? {} : { resumeRequestedAt: change.at }),
      },
      cleanup: { kind: "forget", runId: plan.owner },
    })
      ? { ok: true }
      : { ok: false, reason: "not_undoable" };
  };
}
