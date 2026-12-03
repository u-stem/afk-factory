import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

export type SyncPullRequests = () => Promise<void>;

type SyncPullRequestsDeps = {
  readonly runs: Pick<RunRepository, "listInReview">;
  readonly workItems: Pick<WorkItemRepository, "setStatus">;
  readonly pullRequests: Pick<PullRequestHost, "state">;
  readonly git: Pick<GitWorkspace, "removeWorktree">;
  /** `runs` は、実行ごとの場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  /** 取り込みを止めない失敗を記録する。worktree を消せなかったときに使う。 */
  readonly onError: (error: unknown) => void;
};

/**
 * 確認待ちの PR の状態を取り込むユースケースを作る。
 *
 * マージされた PR の作業項目は完了に、マージせずに閉じた PR の作業項目は中止にし、どちらでも worktree を片付ける。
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
  if (state === "merged") {
    deps.workItems.setStatus(run.workItemId, "in_review", "done");
  } else if (state === "closed") {
    deps.workItems.setStatus(run.workItemId, "in_review", "canceled");
  } else {
    return;
  }
  // 状態は先に移す。worktree を消せなくても、PR の結果は作業項目に出すため。
  try {
    await deps.git.removeWorktree(
      run.repository,
      `${deps.dirs.runs}/${run.id}/worktree`,
      run.branch,
    );
  } catch (error) {
    deps.onError(error);
  }
}
