import { heldRunOf } from "@/server/application/held-ci-files";
import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

export type ApprovePush = (
  workItemId: string,
  runId: string,
  input: { readonly head: string },
) => Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" | "conflict" }
>;

const OK = { ok: true } as const;
const NOT_FOUND = { ok: false, reason: "not_found" } as const;
const CONFLICT = { ok: false, reason: "conflict" } as const;

/**
 * 人が、CI のファイルの変更で止めた実行の「push してよい」を押すユースケースを作る。
 *
 * 画面が見せたコミット(`head`)が、止めたコミットと違えば `conflict` にする。見ていない変更を許させないため。
 * 作業項目が一時停止でないか、作業場所がなければ `conflict` にする。再開しても `worktree_missing` で失敗するため。
 * すでに同じコミットを許していれば、何もせずに成功にする(2回押しても同じ)。
 * 許したら、許したコミットと時刻を実行に書き、状態の履歴に理由 `push_approved` で残す(状態は一時停止のまま)。
 * 同じトランザクションで「再開」を押した時刻も書く(押してあれば残す)。着手の確かめが、ほかの再開と同じく再開する。
 * 書いた後に、着手を確かめさせる(`onMayStart`)。
 *
 * @param deps 作業項目と実行の保存先、作業場所の ports、実行ごとの場所の置き場、時刻の ports、着手を確かめさせる関数。
 * @returns 作業項目と実行の ID、見せたコミットを受け取り、成功か理由を返す関数。
 */
export function createApprovePush(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "setStatus">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly git: Pick<GitWorkspace, "hasWorktree">;
  /** `runs` は、実行ごとの場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
  readonly onMayStart: () => void;
}): ApprovePush {
  return async (workItemId, runId, input) => {
    const item = deps.workItems.findById(workItemId);
    if (item === undefined) return NOT_FOUND;
    const held = heldRunOf(deps.runs, workItemId, runId);
    if (!held.ok) return held;
    const { run } = held;
    if (item.status !== "paused" || input.head !== run.heldSha) {
      return CONFLICT;
    }
    if (run.pushAllowedSha === run.heldSha) return OK;
    if (!(await deps.git.hasWorktree(`${deps.dirs.runs}/${run.id}/worktree`))) {
      return CONFLICT;
    }
    const now = deps.clock.now();
    // 状態は一時停止のまま、履歴の1行と実行の変更を、1つのトランザクションで書く。
    // 待つ間に中止されていれば、状態が一時停止でないので書かない。
    const written = deps.workItems.setStatus(workItemId, "paused", "paused", {
      at: now,
      actor: "human",
      reason: "push_approved",
      runId: run.id,
      run: {
        pushAllowedSha: run.heldSha,
        pushAllowedAt: now,
        resumeRequestedAt: run.resumeRequestedAt ?? now,
      },
    });
    if (!written) return CONFLICT;
    deps.onMayStart();
    return OK;
  };
}
