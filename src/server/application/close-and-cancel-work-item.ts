import {
  type ClosePullRequestInput,
  type CloseRefusal,
  createCloseWorkItemPullRequest,
} from "@/server/application/close-work-item-pull-request";
import type { FactoryHold } from "@/server/application/factory-hold";
import type { FinishReviewItemsOfPullRequest } from "@/server/application/finish-review-items-of-pull-request";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { PullRequestHost } from "@/server/application/ports/pull-request-host";
import type { RunCleanupRepository } from "@/server/application/ports/run-cleanup-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { workTreePath } from "@/server/application/run-paths";
import { workTreeOwnerId } from "@/server/domain/run";

type CloseAndCancelWorkItemResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: CloseRefusal };

export type CloseAndCancelWorkItem = (
  id: string,
  input: ClosePullRequestInput,
) => Promise<CloseAndCancelWorkItemResult>;

/**
 * 確認待ちのタスクの PR を閉じ、タスクを中止にするユースケースを作る。
 *
 * ファクトリーが PR を閉じる、2つの場面の1つである。もう1つは「やり直す」(`createCloseAndRetryWorkItem`)で、同じ前半を使う。
 * ファクトリーが作った PR なので、止めるときに、画面を離れて GitHub で閉じなくてよいようにする。
 * PR を開いたままタスクだけを中止にすると、誰も見ていない PR が残るため、中止は PR を閉じる。
 * 次の2つを、この順に行う。
 * 1. PR を閉じ、タスクを中止にする(`createCloseWorkItemPullRequest`)。守る条件と、競合したときの扱いは、そちらにある。
 * 2. PR を作った実行の worktree とローカルのブランチを消す。PR の取り込みが、閉じた PR のタスクに行う片付けと同じである。
 *    消せなければ、片付けの予定に残して次の回に任せ、成功を返す。PR の結果をタスクに出すことを優先する。
 * 取り込みが先に中止にしたとき(`finishedByThis` が偽)は、2 を行わない。取り込みが、自分で中止にした後に、同じ片付けを行うため。
 * 重ねて消すと、同じ複製で git が並んで動く。やり直しが同じブランチの名前を選び直した後なら、新しい実行のブランチを、名前で消してしまう。
 * 中止にできなかったとき(`closed_not_finished`)は、worktree を消さない。動いている修正の実行が使っている。
 *
 * @param deps タスクと実行の保存先、PR と git の ports、片付けの予定の保存先、実行の場所の置き場、時刻の ports、失敗を記録する関数。
 *   `onError` は、PR を閉じられなかった理由と、worktree を消せなかった理由を記録する。
 * @returns 閉じて中止にするまでに断られれば、その理由を、できたら成功を返す関数。
 */
export function createCloseAndCancelWorkItem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById" | "finish">;
  readonly runs: Pick<
    RunRepository,
    "listInReview" | "findById" | "closedPullRequestRunIds" | "update"
  >;
  readonly changeRequests: Pick<ChangeRequestRepository, "findQueued">;
  readonly pullRequests: Pick<PullRequestHost, "state" | "close">;
  /** 新しい作業の開始を止めているか。止めている間は、PR を閉じない(`createCloseWorkItemPullRequest`)。 */
  readonly hold: Pick<FactoryHold, "active">;
  readonly finishReviews: FinishReviewItemsOfPullRequest;
  readonly git: Pick<GitWorkspace, "removeWorktree">;
  /** 消せなかった worktree を、後で片付ける予定。 */
  readonly cleanups: Pick<RunCleanupRepository, "schedule">;
  /** `runs` は、実行の場所を置くフォルダの絶対パス。 */
  readonly dirs: { readonly runs: string };
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
}): CloseAndCancelWorkItem {
  const closeWorkItemPullRequest = createCloseWorkItemPullRequest(deps);

  return async (id, input) => {
    const closed = await closeWorkItemPullRequest(id, input);
    if (!closed.ok) return closed;
    const { origin } = closed;
    if (!closed.finishedByThis) return { ok: true };
    try {
      await deps.git.removeWorktree(
        origin.repository,
        workTreePath(deps.dirs, workTreeOwnerId(origin)),
        origin.branch,
      );
    } catch (error) {
      deps.cleanups.schedule({
        runId: workTreeOwnerId(origin),
        repository: origin.repository,
        branch: origin.branch,
        removeRunFolder: false,
        dueAtMs: deps.clock.now().getTime(),
      });
      deps.onError(error);
    }
    return { ok: true };
  };
}
