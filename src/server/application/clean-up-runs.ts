import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RunCleanupRepository } from "@/server/application/ports/run-cleanup-repository";
import type { RunFolders } from "@/server/application/ports/run-folders";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { RunControl } from "@/server/application/run-control";
import { workTreePath } from "@/server/application/run-paths";

export type CleanUpRuns = () => Promise<number>;

/**
 * 片付けの予定のうち、時刻の来たものを片付けるユースケースを作る。
 *
 * 実行の worktree と、複製のローカルのブランチを消す。完全に消した作業項目の実行は、実行のフォルダごと消す。
 * 片付ける直前に、予定を取り出す(取り出した予定は消える)。失敗したら予定を戻し、次の回にまた試す。
 * 取り出せなければ、片付けない。読んだ後に、中止を元に戻したかやり直して、予定が消えているため。
 * 取り出した後は、中止を元に戻せない。元に戻す操作も、同じ予定を取り出せたときだけ戻すため。
 * ほかの実行の行が同じリポジトリの同じブランチを使っていれば、ブランチは消さない。やり直しが、消した名前を選び直していることがあるため。
 * 同じ worktree とブランチを使う、修正の実行は、ほかの実行に数えない。
 * 予定の実行の ID は、worktree を持つ実行(PR を作る実行)のもの。完全に消す作業項目の修正の実行は、worktree のない予定を持ち、実行のフォルダだけを消す。
 * 実行の流れが動いている間は、次の予定を取り出さず、残りを次の回に回す。流れと同じ複製で git を動かし、ロックを取り合わないため。
 *
 * @param deps 予定の保存先、git の ports、実行の場所、時刻の ports、実行の保存先、実行の流れ、実行の場所の置き場、片付けを止めない失敗の記録先。
 * @returns 片付けた予定の数を返す関数。
 */
export function createCleanUpRuns(deps: {
  readonly cleanups: Pick<
    RunCleanupRepository,
    "listDue" | "take" | "schedule"
  >;
  readonly git: Pick<GitWorkspace, "removeWorktree">;
  readonly folders: Pick<RunFolders, "remove">;
  readonly clock: Clock;
  readonly runs: Pick<RunRepository, "hasOtherOnBranch">;
  readonly control: Pick<RunControl, "hasActive">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  /** `message` は、どの実行の片付けかを書いた英語の文。 */
  readonly onError: (message: string, error: unknown) => void;
}): CleanUpRuns {
  return async () => {
    let cleaned = 0;
    for (const due of deps.cleanups.listDue(deps.clock.now().getTime())) {
      if (deps.control.hasActive()) break;
      const cleanup = deps.cleanups.take(due.runId);
      if (cleanup === undefined) continue;
      try {
        await deps.git.removeWorktree(
          cleanup.repository,
          workTreePath(deps.dirs, cleanup.runId),
          deps.runs.hasOtherOnBranch(
            cleanup.runId,
            cleanup.repository,
            cleanup.branch,
          )
            ? null
            : cleanup.branch,
        );
        if (cleanup.removeRunFolder) await deps.folders.remove(cleanup.runId);
        cleaned += 1;
      } catch (error) {
        deps.cleanups.schedule(cleanup);
        deps.onError(`Failed to clean up run ${cleanup.runId}:`, error);
      }
    }
    return cleaned;
  };
}
