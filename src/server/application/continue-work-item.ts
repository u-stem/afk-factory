import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { workTreePath } from "@/server/application/run-paths";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import {
  judgeContinue,
  validateInputNote,
} from "@/server/domain/input-request";
import { workTreeOwnerId } from "@/server/domain/run";
import type { FieldError } from "@/server/domain/validation";

type ContinueWorkItemResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        | "not_found"
        | "not_continuable"
        | "input_request_changed"
        | "worktree_missing";
    }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly FieldError[];
    };

export type ContinueWorkItem = (
  id: string,
  input: {
    readonly inputRequestId: string;
    readonly note: string;
    /** 「続ける」を送った入口。 */
    readonly entry: DecisionEntry;
  },
) => Promise<ContinueWorkItemResult>;

const NOT_FOUND = { ok: false, reason: "not_found" } as const;
const NOT_CONTINUABLE = { ok: false, reason: "not_continuable" } as const;
const WORKTREE_MISSING = { ok: false, reason: "worktree_missing" } as const;

/**
 * 入力待ちのタスクに、人が補足を渡して「続ける」を押すユースケースを作る。
 *
 * 補足は前後の空白を除き、空なら null にして残す(補足なしで続ける)。上限を超えたら `invalid` を返す。
 * 画面が見せた止まり(`inputRequestId`)が、今の開いた止まりと違えば `input_request_changed` を返す。見ていない止まりに答えさせないため。
 * タスクが入力待ちでないか、開いた止まりがないか、もう答えていれば `not_continuable` を返す。
 * 止まった実行の作業のフォルダがなければ `worktree_missing` を返す。続けても、同じ理由で失敗するため。
 * 作業のフォルダを確かめた後に、タスクと止まりを読み直してから書く(`approve-push.ts` と同じ形)。待つ間の中止、やり直し、ほかの「続ける」は、読み直した結果の理由で断る。
 * 書くのは、補足と、答えた時刻と入口だけである。タスクの状態は動かさない。続きの実行を始めるのは、着手の確かめ(`start-next-work-item.ts`)である。
 * 書いた後に、着手を確かめさせる(`onMayStart`)。
 *
 * @param deps タスク、実行、止まりの保存先、git の ports、実行の場所の置き場、時刻の ports、着手を確かめさせる関数。
 * @returns タスクの ID と、画面が見せた止まりの ID と補足を受け取り、成功か理由を返す関数。
 */
export function createContinueWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly inputRequests: Pick<InputRequestRepository, "findOpen" | "answer">;
  readonly git: Pick<GitWorkspace, "hasWorktree">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
  readonly onMayStart: () => void;
}): ContinueWorkItem {
  // タスクと開いた止まりを読み、続けてよいかを決める。続けてよければ、開いた止まりを返す。
  function judged(id: string, requestId: string) {
    const item = deps.workItems.findById(id);
    if (item === undefined) return NOT_FOUND;
    const open = deps.inputRequests.findOpen(id);
    if (open === undefined) return NOT_CONTINUABLE;
    const verdict = judgeContinue({ status: item.status, requestId, open });
    if (verdict !== "ok") return { ok: false, reason: verdict } as const;
    return { ok: true, open } as const;
  }

  return async (id, input) => {
    const note = validateInputNote(input.note);
    if (!note.ok) return { ok: false, reason: "invalid", errors: note.errors };
    const first = judged(id, input.inputRequestId);
    if (!first.ok) return first;
    const stopped = deps.runs.findById(first.open.runId);
    if (stopped === undefined) return NOT_CONTINUABLE;
    const worktree = workTreePath(deps.dirs, workTreeOwnerId(stopped));
    if (!(await deps.git.hasWorktree(worktree))) return WORKTREE_MISSING;
    // 作業のフォルダを確かめて待つ間に、中止、やり直し、ほかの「続ける」が入りうる。
    // 読み直しから書くまでは await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、確かめと書き込みが一続きになる。
    const again = judged(id, input.inputRequestId);
    if (!again.ok) return again;
    if (
      !deps.inputRequests.answer(
        again.open.id,
        note.value,
        deps.clock.now(),
        input.entry,
      )
    ) {
      return NOT_CONTINUABLE;
    }
    deps.onMayStart();
    return { ok: true };
  };
}
