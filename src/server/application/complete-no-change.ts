import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { workTreePath } from "@/server/application/run-paths";
import type { DecisionEntry } from "@/server/domain/decision-entry";
import { isUntouchedWork, judgeComplete } from "@/server/domain/input-request";
import { workTreeOwnerId } from "@/server/domain/run";

type CompleteNoChangeResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        | "not_found"
        | "not_completable"
        | "input_request_changed"
        | "work_changed";
    };

export type CompleteNoChange = (
  id: string,
  input: {
    readonly inputRequestId: string;
    /** 元の Issue も閉じるか。人が選ぶ。元が Issue でないタスクでは、予定を足さない。 */
    readonly closeIssue: boolean;
    /** 完了にした入口。状態の履歴に残す。 */
    readonly entry: DecisionEntry;
  },
) => Promise<CompleteNoChangeResult>;

const NOT_FOUND = { ok: false, reason: "not_found" } as const;
const NOT_COMPLETABLE = { ok: false, reason: "not_completable" } as const;

/**
 * 入力待ちのタスクを、人が「変更不要で完了にする」ユースケースを作る。
 *
 * エージェントが、すでに解消済みで変更は要らないと結論し、何も変えずに止まったタスクを、人が完了にする。
 * 完了にしてよい条件は、すべて満たすこと。
 * - タスクが入力待ちで、開いた止まりがあり、まだ答えていない(`judgeComplete`)
 * - 画面が見せた止まり(`inputRequestId`)が、今の開いた止まりと同じ
 * - 作業のフォルダがあり、git の今の状態で、HEAD が実行のブランチにいて、ブランチの先頭が着手のコミットのままで、コミットしていない変更がない(`isUntouchedWork`)
 * 止まりの事実(`facts`)は止まったときの写しなので、使わない。git が読めなければ、`not_completable` で断る。
 * 着手のコミットとブランチは、止まった実行が持つ。続きの実行は、連なりの最初の実行から写しているので、同じ値である。
 *
 * 作業のフォルダを読んで待つ間に、中止、やり直し、「続ける」が入りうる。待った後に、タスクと止まりを読み直してから書く(`continue-work-item.ts` と同じ形)。
 * 読み直しから書き込みまで、await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 * 書き込みは1つのトランザクションで、状態、履歴、止まりを閉じること、並んでいる修正依頼の取り下げ、作業のフォルダの片付けの予定を書く。
 * 人が「元の Issue も閉じる」を選んだとき(`closeIssue`)は、元の Issue を閉じる予定も、同じトランザクションで書く。GitHub には、ここでは書かない。背景の回が行う(`close-issues.ts`)。
 * 書いた後に、閉じる回を、次の間隔を待たずに流させる(`onMayClose`)。
 * 手つかずなので、片付けはすぐ予定する。実行は、失敗のまま残す。
 * 履歴の行は、人(`human`)が理由 `no_change_needed` で移したものとして残す。
 *
 * @param deps タスク、実行、止まりの保存先、git の ports、実行の場所の置き場、時刻の ports、閉じる回を流させる関数。
 * @returns タスクがなければ `not_found` を、完了にしてよい状態でなければ `not_completable` を、見せた止まりが今の止まりと違えば `input_request_changed` を、作業のフォルダに変更が残っていれば `work_changed` を、完了にしたら成功を返す関数。
 */
export function createCompleteNoChange(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "finish">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly inputRequests: Pick<InputRequestRepository, "findOpen">;
  readonly git: Pick<
    GitWorkspace,
    "hasWorktree" | "branchHead" | "isClean" | "currentBranch"
  >;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
  readonly onMayClose: () => void;
}): CompleteNoChange {
  // タスクと開いた止まりを読み、完了にしてよいかを決める。よければ、開いた止まりを返す。
  function judged(id: string, requestId: string) {
    const item = deps.workItems.findById(id);
    if (item === undefined) return NOT_FOUND;
    const open = deps.inputRequests.findOpen(id);
    if (open === undefined) return NOT_COMPLETABLE;
    const verdict = judgeComplete({ status: item.status, requestId, open });
    if (verdict !== "ok") return { ok: false, reason: verdict } as const;
    return { ok: true, open } as const;
  }

  // HEAD が指すブランチと、ブランチの先頭と、コミットしていない変更を、git の今の状態から読む。読めなければ undefined。
  async function readWork(
    repository: string,
    worktree: string,
    branch: string,
  ) {
    try {
      return {
        currentBranch: await deps.git.currentBranch(worktree),
        head: await deps.git.branchHead(repository, worktree, branch),
        clean: await deps.git.isClean(worktree),
      };
    } catch {
      return undefined;
    }
  }

  return async (id, input) => {
    const first = judged(id, input.inputRequestId);
    if (!first.ok) return first;
    const stopped = deps.runs.findById(first.open.runId);
    if (stopped === undefined || stopped.startSha === null) {
      return NOT_COMPLETABLE;
    }
    const ownerId = workTreeOwnerId(stopped);
    const worktree = workTreePath(deps.dirs, ownerId);
    if (!(await deps.git.hasWorktree(worktree))) return NOT_COMPLETABLE;
    const work = await readWork(stopped.repository, worktree, stopped.branch);
    if (work === undefined) return NOT_COMPLETABLE;
    // 作業のフォルダを読んで待つ間に、中止、やり直し、「続ける」が入りうる。読み直しから書くまでは await を挟まない。
    const again = judged(id, input.inputRequestId);
    if (!again.ok) return again;
    if (
      !isUntouchedWork({
        ...work,
        branch: stopped.branch,
        startSha: stopped.startSha,
      })
    ) {
      return { ok: false, reason: "work_changed" };
    }
    const now = deps.clock.now();
    const finished = deps.workItems.finish(id, "awaiting_input", "done", {
      at: now,
      actor: "human",
      reason: "no_change_needed",
      runId: again.open.runId,
      entry: input.entry,
      // 止まりは、続きを始めずに閉じる。次の止まりと区別するため。
      inputRequests: "close",
      withdrawRequests: true,
      closeIssue: input.closeIssue,
      // 手つかずで、残す作業がない。作業のフォルダとブランチは、すぐ片付ける。
      cleanup: {
        kind: "schedule",
        cleanup: {
          runId: ownerId,
          repository: stopped.repository,
          branch: stopped.branch,
          removeRunFolder: false,
          dueAtMs: now.getTime(),
        },
      },
    });
    if (!finished) return NOT_COMPLETABLE;
    if (input.closeIssue) deps.onMayClose();
    return { ok: true };
  };
}
