import {
  listOccupiedRuns,
  workTreeOwnerOf,
} from "@/server/application/occupied-runs";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RunCleanupRepository } from "@/server/application/ports/run-cleanup-repository";
import type { RunFolders } from "@/server/application/ports/run-folders";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { RunControl } from "@/server/application/run-control";
import { workTreePath } from "@/server/application/run-paths";
import { canceledWorkThreshold } from "@/server/domain/retention";

export type CleanUpRuns = () => Promise<number>;

/**
 * 片付けの予定のうち、時刻の来たものを片付けるユースケースを作る。
 *
 * 実行の worktree と、その作業ごとの複製を消す。完全に消したタスクの実行は、実行のフォルダごと消す。
 * 中止したタスクのものは、中止から設定の日数(`canceledWorkDays`)が過ぎてから片付ける。日数は片付けるたびに読むので、変えると、前に中止したものにも、片付けの途中でも効く。
 * 片付ける直前に、予定を取り出す(取り出した予定は消える)。失敗したら予定を戻し、次の回にまた試す。
 * 取り出せなければ、片付けない。読んだ後に、中止を元に戻したかやり直して、予定が消えているため。
 * 取り出した後は、中止を元に戻せない。元に戻す操作も、同じ予定を取り出せたときだけ戻すため。
 * ほかの実行の行が同じリポジトリの同じブランチを使っていれば、前の版が共有の複製に作ったブランチは消さない。やり直しが、消した名前を選び直していることがあるため。
 * 同じ worktree とブランチを使う、修正の実行は、ほかの実行に数えない。
 * 予定の実行の ID は、worktree を持つ実行(PR を作る実行)のもの。完全に消すタスクの修正の実行は、worktree のない予定を持ち、実行のフォルダだけを消す。
 * worktree の持ち主の実行が枠を使っている予定は、取り出さずに飛ばし、残りを片付ける。
 * 枠を使っているのは、進行中の実行と、止めた後も流れが終わっていない実行である。持ち主は、修正の実行と続きの実行が使う worktree の元の実行も含む。
 * 飛ばした予定は残り、流れが終わった後の回で片付く。ほかの実行が動いている間も、複製の git は短い手順ごとに錠で順に流れる(`GitWorkspace`)ので、片付けを止めない。
 *
 * @param deps 予定の保存先、git の ports、実行の場所、時刻の ports、設定、実行の保存先、実行の流れ、実行の場所の置き場、片付けを止めない失敗の記録先。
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
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly runs: Pick<
    RunRepository,
    "hasOtherOnBranch" | "listRunning" | "findById"
  >;
  readonly control: Pick<RunControl, "activeRunIds">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  /** `message` は、どの実行の片付けかを書いた英語の文。 */
  readonly onError: (message: string, error: unknown) => void;
}): CleanUpRuns {
  return async () => {
    let cleaned = 0;
    // 回の始めに1回だけ読む。片付けは、着手の確かめと同じ錠(`gitTurn`)の中で流れ、着手の確かめだけが実行を始める。
    // そのため、片付けの間に、枠を使う実行が増えることはない。流れが終わって減る分は、次の回が片付ける。
    const owners = new Set(listOccupiedRuns(deps).map(workTreeOwnerOf));
    const now = deps.clock.now();
    const canceledBeforeMs = () =>
      canceledWorkThreshold(now, deps.settings.get().canceledWorkDays);
    for (const due of deps.cleanups.listDue(
      now.getTime(),
      canceledBeforeMs(),
    )) {
      if (owners.has(due.runId)) continue;
      const cleanup = deps.cleanups.take(due.runId);
      if (cleanup === undefined) continue;
      // 先のフォルダを消す間に、残す日数を延ばしたか、中止を元に戻してもう一度中止にしたもの。まだ残すものなので、予定を戻す。
      if (cleanup.afterCancel && cleanup.dueAtMs > canceledBeforeMs()) {
        deps.cleanups.schedule(cleanup);
        continue;
      }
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
