import {
  isSameRepository,
  type RepositoryOwner,
} from "@/server/domain/repository-identity";

/** 実行が読む PR か、書く PR。リポジトリと番号で見分ける。 */
export type PullRequestRef = {
  readonly repository: RepositoryOwner;
  readonly number: number;
};

/**
 * 枠を使っている実行の、重なりを決める材料。
 *
 * 動いている実行と、止めた後も流れが終わっていない実行の、両方である。
 */
export type OccupyingRun = {
  readonly runId: string;
  /** PR を書く流れ(実装と初期設定)か。調査とレビューは書かない。 */
  readonly writes: boolean;
  /** 実行のリポジトリ。分からなければ null で、どのリポジトリとも重なるものとして扱う。 */
  readonly repository: RepositoryOwner | null;
  /** 実行が使う worktree の持ち主の実行(`workTreeOwnerId`)。 */
  readonly workTreeOwnerId: string;
  /** 書く PR か、レビューが読む PR。持たなければ null。 */
  readonly pullRequest: PullRequestRef | null;
};

/**
 * 始めようとする実行の、重なりを決める材料。`OccupyingRun` から実行の ID を除いたもの。
 *
 * `workTreeOwnerId` は、新しい worktree を作る実行(待機中の項目の着手)では null で、ほかの実行と重ならない。
 */
export type PlacementCandidate = Omit<
  OccupyingRun,
  "runId" | "workTreeOwnerId"
> & { readonly workTreeOwnerId: string | null };

/**
 * 枠が空いていても、実行を始められない理由。
 *
 * - `worktree_in_use`: 同じ worktree の持ち主の実行が、枠を使っている
 * - `repository_busy`: 同じリポジトリで、PR を書く実行が上限(`parallelWrites`)に達しているか、同じ PR を別の実行が書いている
 * - `pull_request_busy`: 同じ PR を、レビューと書く実行が取り合っている
 *
 * 枠の数は、ここでは見ない。枠が全部使われているかは、着手の確かめが数で決める(`parallelRuns`)。
 */
export type PlacementBlock =
  "worktree_in_use" | "repository_busy" | "pull_request_busy";

// 2つの PR が同じか。リポジトリは GitHub の ID、なければ名前で見分ける。
function samePullRequest(a: PullRequestRef, b: PullRequestRef): boolean {
  return a.number === b.number && isSameRepository(a.repository, b.repository);
}

// リポジトリが同じか。分からないリポジトリは、どれとも重なるものとして扱う。
function overlaps(
  a: RepositoryOwner | null,
  b: RepositoryOwner | null,
): boolean {
  return a === null || b === null || isSameRepository(a, b);
}

/**
 * 枠が空いていても、実行を始められない理由を答える。枠の数は見ない。
 *
 * 次の順に確かめる。
 * - 同じ worktree の持ち主の実行が、枠を使っていないか(同じ worktree を2つの流れで触らないため)
 * - 書く実行は、同じ PR を別の実行が書いていないか(同じ PR を、2つの実行で直さないため)
 * - 書く実行は、同じリポジトリで書く実行が、上限(`writeLimit`)に達していないか
 * - PR を読むレビューと、PR を書く実行は、同じ PR で重ならないか(動く先頭を、レビューしないため)
 * リポジトリの見分けは `isSameRepository` と同じである。分からないリポジトリで書く実行は、ほかの書く実行と重なる。
 *
 * @param input `candidate` は始めようとする実行。`occupied` は枠を使っている実行。
 *   `writeLimit` は、同じリポジトリで同時に書ける実行の数(`parallelWrites`)。
 * @returns 始められない理由。始められれば undefined。
 */
export function placementBlock(input: {
  readonly candidate: PlacementCandidate;
  readonly occupied: readonly OccupyingRun[];
  readonly writeLimit: number;
}): PlacementBlock | undefined {
  const { candidate, occupied, writeLimit } = input;
  if (
    candidate.workTreeOwnerId !== null &&
    occupied.some((run) => run.workTreeOwnerId === candidate.workTreeOwnerId)
  ) {
    return "worktree_in_use";
  }
  const { pullRequest } = candidate;
  if (candidate.writes) {
    const writers = occupied.filter(
      (run) => run.writes && overlaps(run.repository, candidate.repository),
    );
    if (
      writers.length >= writeLimit ||
      (pullRequest !== null &&
        writers.some(
          (run) =>
            run.pullRequest !== null &&
            samePullRequest(run.pullRequest, pullRequest),
        ))
    ) {
      return "repository_busy";
    }
  }
  if (
    pullRequest !== null &&
    occupied.some(
      (run) =>
        run.writes !== candidate.writes &&
        run.pullRequest !== null &&
        samePullRequest(run.pullRequest, pullRequest),
    )
  ) {
    return "pull_request_busy";
  }
  return undefined;
}

/**
 * レビューが、PR を直す作業の、始まるのを待つべきかを答える。
 *
 * 直す作業(修正依頼と、再開できる一時停止の修正)が、枠を使う実行のせいで始められないとき、その PR のレビューは先に始めない。
 * 先に始めると、すぐ動く先頭を、レビューしてしまうため。
 *
 * @param candidate 始めようとする実行。
 * @param blocked 枠を使う実行のせいで始められない、直す作業が書く PR。
 * @returns 待つべきなら true。書く実行と、PR を持たない実行は、待たない。
 */
export function heldByBlockedWork(
  candidate: PlacementCandidate,
  blocked: readonly PullRequestRef[],
): boolean {
  const { pullRequest } = candidate;
  return (
    !candidate.writes &&
    pullRequest !== null &&
    blocked.some((other) => samePullRequest(other, pullRequest))
  );
}
