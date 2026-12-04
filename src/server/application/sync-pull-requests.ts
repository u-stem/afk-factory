import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RunCleanupRepository } from "@/server/application/ports/run-cleanup-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

export type SyncPullRequests = () => Promise<void>;

type SyncPullRequestsDeps = {
  readonly runs: Pick<RunRepository, "listInReview">;
  readonly workItems: Pick<WorkItemRepository, "finish">;
  readonly pullRequests: Pick<PullRequestHost, "state">;
  readonly git: Pick<GitWorkspace, "removeWorktree">;
  /** 消せなかった worktree を、後で片付ける予定。 */
  readonly cleanups: Pick<RunCleanupRepository, "schedule">;
  /** 完了か中止になった時刻を読む。 */
  readonly clock: Clock;
  /** `runs` は、実行ごとの場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  /** 取り込みを止めない失敗を記録する。worktree を消せなかったときに使う。 */
  readonly onError: (error: unknown) => void;
};

/**
 * 確認待ちの PR の状態を取り込むユースケースを作る。
 *
 * マージされた PR の作業項目は完了に、マージせずに閉じた PR の作業項目は中止にし、どちらでも worktree を片付ける。
 * worktree を消せなければ、片付けの予定に残し、次の片付けの回にまた試す。
 * 完了か中止にした時刻を、終わった時刻として書く。PR が閉じた時刻ではなく、取り込んだ時刻である。
 * 開いている PR と、読めなかった PR の作業項目は変えない。読めなかった PR は、次の回にまた読む。
 * 削除の印を付けた作業項目の PR も読む。PR は GitHub に残っていて、項目は 30 日の間は元に戻せるため。
 *
 * @param deps ports と、実行ごとの場所の置き場。
 * @returns 確認待ちの実行を順に調べ、終わるまで待つ関数。
 */
export function createSyncPullRequests(
  deps: SyncPullRequestsDeps,
): SyncPullRequests {
  return async () => {
    const seen = new Set<string>();
    for (const run of deps.runs.listInReview()) {
      // 新しい順に並ぶので、作業項目ごとに最新の実行だけを見る。
      // 前の実行の PR は、閉じてからやり直したものなので、今の状態を決めない。
      if (seen.has(run.workItemId)) continue;
      seen.add(run.workItemId);
      await syncRun(deps, run);
    }
  };
}

async function syncRun(deps: SyncPullRequestsDeps, run: Run): Promise<void> {
  if (run.prNumber === null) return;
  const state = await deps.pullRequests.state(run.repository, run.prNumber);
  if (state !== "merged" && state !== "closed") return;
  deps.workItems.finish(
    run.workItemId,
    "in_review",
    state === "merged" ? "done" : "canceled",
    {
      at: deps.clock.now(),
      actor: "factory",
      reason: state === "merged" ? "pr_merged" : "pr_closed",
      runId: run.id,
    },
  );
  // 状態は先に移す。worktree を消せなくても、PR の結果は作業項目に出すため。
  try {
    await deps.git.removeWorktree(
      run.repository,
      `${deps.dirs.runs}/${run.id}/worktree`,
      run.branch,
    );
  } catch (error) {
    deps.cleanups.schedule({
      runId: run.id,
      repository: run.repository,
      branch: run.branch,
      removeRunFolder: false,
      dueAtMs: deps.clock.now().getTime(),
    });
    deps.onError(error);
  }
}
