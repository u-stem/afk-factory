import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RunCleanupRepository } from "@/server/application/ports/run-cleanup-repository";
import type {
  InReviewRun,
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import { workTreePath } from "@/server/application/run-paths";
import type { StartBlocks } from "@/server/application/start-blocks";
import { countHumanCommits, workTreeOwnerId } from "@/server/domain/run";
import { isSetupKind } from "@/server/domain/work-item";

export type SyncPullRequests = () => Promise<void>;

type SyncPullRequestsDeps = {
  readonly runs: Pick<RunRepository, "listInReview">;
  readonly workItems: Pick<WorkItemRepository, "finish">;
  /** 設定のファイルの確かめの記憶。着手の確かめと同じものを渡す。 */
  readonly configs: Pick<RepositoryConfigs, "forget">;
  /** 着手できない印の置き場。着手の確かめと同じものを渡す。 */
  readonly blocks: Pick<StartBlocks, "clearConfig">;
  /** 初期設定の PR がマージされた後に呼ぶ。設定のファイルを待っていた作業項目に、次の間隔を待たずに着手するため。 */
  readonly onMayStart: () => void;
  readonly pullRequests: Pick<PullRequestHost, "state">;
  readonly git: Pick<GitWorkspace, "pullRequestCommits" | "removeWorktree">;
  /** 複製に触る git を、ほかの git(着手の確かめ、片付け)と1つずつ流す錠。 */
  readonly gitTurn: <T>(task: () => Promise<T>) => Promise<T>;
  /** 消せなかった worktree を、後で片付ける予定。 */
  readonly cleanups: Pick<RunCleanupRepository, "schedule">;
  /** 完了か中止になった時刻を読む。 */
  readonly clock: Clock;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  /** 取り込みを止めない失敗を記録する。人のコミットを数えられなかったときと、worktree を消せなかったときに使う。 */
  readonly onError: (error: unknown) => void;
};

/**
 * 確認待ちの PR の状態を取り込むユースケースを作る。
 *
 * マージされた PR の作業項目は完了に、マージせずに閉じた PR の作業項目は中止にし、どちらでも worktree を片付ける。
 * マージされた PR は、完了にする前に、origin の PR の参照を読んで、人が足したコミットの数を数える(`countHumanCommits`)。
 * 数は、完了への移り変わりと同じトランザクションで、実行に書く。複製に触るので、git の順番待ち(`gitTurn`)の中で読む。
 * 数えられなければ、数を書かずに完了にする。PR の結果を作業項目に出すことを優先するため。
 * 閉じた PR では数えない。
 * worktree を消せなければ、片付けの予定に残し、次の片付けの回にまた試す。
 * 初期設定の項目の PR がマージされたときは、完了にした後に、そのリポジトリの設定のファイルの印(ないものと壊れているもの)を外し、設定のファイルの確かめの記憶を忘れ、着手の確かめを頼む。
 * 設定のファイルがない記憶と印のまま、確かめ直しの間隔を待たず、そのリポジトリの待機中の項目が着手できるようにするため。
 * 完了か中止にした時刻を、終わった時刻として書く。PR が閉じた時刻ではなく、取り込んだ時刻である。
 * 開いている PR と、読めなかった PR の作業項目は変えない。読めなかった PR は、次の回にまた読む。
 * 削除の印を付けた作業項目の PR も読む。PR は GitHub に残っていて、項目は 30 日の間は元に戻せるため。
 *
 * @param deps ports と、git の順番待ちと、実行の場所の置き場。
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

async function syncRun(
  deps: SyncPullRequestsDeps,
  run: InReviewRun,
): Promise<void> {
  const { prNumber } = run;
  if (prNumber === null) return;
  const state = await deps.pullRequests.state(run.repository, prNumber);
  if (state !== "merged" && state !== "closed") return;
  const merged = state === "merged";
  // worktree を片付ける前に数える。
  const humanCommitCount = merged
    ? await deps.gitTurn(() => countOnPullRequest(deps, run, prNumber))
    : null;
  const finished = deps.workItems.finish(
    run.workItemId,
    "in_review",
    merged ? "done" : "canceled",
    {
      at: deps.clock.now(),
      actor: "factory",
      reason: merged ? "pr_merged" : "pr_closed",
      runId: run.id,
      ...(humanCommitCount === null ? {} : { run: { humanCommitCount } }),
    },
  );
  // 初期設定の PR がマージされて、設定のファイルが入った。待っていた項目が、すぐ着手できるようにする。
  // 項目が消えていても行う。PR はマージされていて、設定のファイルはもう入っているため。
  if (finished && merged && isSetupKind(run.workItemKind)) {
    deps.blocks.clearConfig(run.repository);
    deps.configs.forget(run.repository);
    deps.onMayStart();
  }
  // 状態は先に移す。worktree を消せなくても、PR の結果は作業項目に出すため。
  try {
    await deps.git.removeWorktree(
      run.repository,
      workTreePath(deps.dirs, workTreeOwnerId(run)),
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

// origin の PR の参照を読み、着手のコミットより後の、人のコミットを数える。数えられなければ null を返す。
// `pullRequestCommits` は例外を投げない約束だが、思わぬ例外でも、状態の移り変わりを止めないために受け止める。
async function countOnPullRequest(
  deps: SyncPullRequestsDeps,
  run: Run,
  prNumber: number,
): Promise<number | null> {
  // PR を作った実行は準備を終えているので、着手のコミットを持つ。持たない行は、数える起点がない。
  if (run.startSha === null) return null;
  try {
    const read = await deps.git.pullRequestCommits(
      run.repository,
      prNumber,
      run.startSha,
    );
    if (!read.ok) {
      deps.onError(
        new Error(
          `Failed to read pull request #${prNumber} of run ${run.id}: ${read.detail}`,
        ),
      );
      return null;
    }
    return countHumanCommits(read.commits);
  } catch (error) {
    deps.onError(error);
    return null;
  }
}
