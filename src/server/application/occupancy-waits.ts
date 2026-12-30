import type { StartBlocks } from "@/server/application/start-blocks";
import {
  heldByBlockedWork,
  type OccupyingRun,
  type PlacementBlock,
  placementBlock,
  type PlacementCandidate,
  type PullRequestRef,
} from "@/server/domain/run-occupancy";
import {
  type DockerProblem,
  isPlacementWait,
  type PlacementWait,
} from "@/server/domain/start-blocker";

/**
 * 人が頼んだ作業(再開、入力待ちの続き、修正依頼)を、重なりを決める材料と一緒に持つ形。
 *
 * `humanAsked` は、人が今頼んだ作業か。打った中身を持たない修正依頼(GitHub のコメントだけ、ファクトリーが並べた依頼)は、含まない。
 * `block` は、枠を使っている実行のせいで、今は始められない理由。始められれば undefined。
 */
export type PlacedWork = {
  readonly workItemId: string;
  readonly humanAsked: boolean;
  readonly placement: PlacementCandidate;
  readonly block: PlacementBlock | undefined;
};

/**
 * 重なりの理由を、タスクに付ける待ちの印にする。
 *
 * 同じ worktree の持ち主の実行が動いているときも、同じリポジトリの作業を待っているので、`repository_busy` にする。
 *
 * @param block 始められない理由。
 */
export function waitOf(block: PlacementBlock): PlacementWait {
  return block === "worktree_in_use" ? "repository_busy" : block;
}

/**
 * 今、始められる作業だけを返す。並びは変えない。
 *
 * 枠を使っている実行のせいで始められない作業は除く。除いた作業は、人が頼んだ作業として数えない。
 * 着手待ちのタスクが、それに止められないようにするため。
 *
 * @param works 人が頼んだ作業。
 * @param scope `human_asked` なら、人が今頼んだ作業だけ。`all` なら、人が頼んでいない修正依頼も含める。
 */
export function startableWork<W extends PlacedWork>(
  works: readonly W[],
  scope: "human_asked" | "all",
): readonly W[] {
  return works.filter(
    (work) => work.block === undefined && (scope === "all" || work.humanAsked),
  );
}

/**
 * 枠を使っている実行のせいで始められない作業が、直す PR を返す。
 *
 * その PR のレビューは、作業が始まるまで始めない(`heldByBlockedWork`)。
 *
 * @param works 人が頼んだ作業。
 */
export function blockedPullRequests(
  works: readonly PlacedWork[],
): readonly PullRequestRef[] {
  return works.flatMap((work) =>
    work.block !== undefined && work.placement.pullRequest !== null
      ? [work.placement.pullRequest]
      : [],
  );
}

/**
 * 人が今頼んだ作業が、VM の空きを待っているかを答える。
 *
 * 待つ間は、VM を使う着手待ちのタスクを始めない(`occupancyWaitOf`)。
 * 前の大きさの VM の続きは、ほかの VM が全部なくなるまで始められない。新しいタスクを先に始めると、いつまでも空かないためである。
 *
 * @param works 人が頼んだ作業。
 */
export function dockerIsClaimed(works: readonly PlacedWork[]): boolean {
  return works.some((work) => work.humanAsked && work.block === "docker_busy");
}

/**
 * 人が頼んだ作業のタスクに、重なりの待ちの印を付け外しする。
 *
 * 始められない作業には、理由の印を付け、`kept` に入れる。始められる作業からは、重なりの印だけを外し、`kept` から除く。
 * 確かめの印と、ほかの待ちの印は、変えない。
 *
 * @param blocks 着手できない印の置き場。
 * @param works 人が頼んだ作業。
 * @param kept この回に、重なりで始められないと確かめたタスクの ID。印を付けたものを足し、外したものを除く。
 */
export function applyOccupancyMarks(
  blocks: StartBlocks,
  works: readonly PlacedWork[],
  kept: Set<string>,
): void {
  for (const { workItemId, block } of works) {
    if (block !== undefined) {
      blocks.setWait(workItemId, waitOf(block));
      kept.add(workItemId);
      continue;
    }
    kept.delete(workItemId);
    if (isPlacementWait(blocks.reasonOf(workItemId))) {
      blocks.clearWait(workItemId);
    }
  }
}

/**
 * 重なりの待ちの印のうち、この回に確かめていないタスクのものを外す。
 *
 * 回の終わりに呼ぶ。印は、今、重なりだけで始められないタスクにだけ残す。
 * 回が門で終わったとき(枠が全部使われている、自動進行が切れている、更新で止めている)、タスクが一覧から消えたとき、
 * 上限で飛ばしたタスクは、重なりのせいだけでは待っていないので、前の回の印を残さない。
 *
 * @param blocks 着手できない印の置き場。
 * @param kept この回に、重なりで始められないと確かめたタスクの ID。
 */
export function dropStaleOccupancyMarks(
  blocks: StartBlocks,
  kept: ReadonlySet<string>,
): void {
  for (const { workItemId, reason } of blocks.list()) {
    if (isPlacementWait(reason) && !kept.has(workItemId)) {
      blocks.clearWait(workItemId);
    }
  }
}

/**
 * 着手待ちのタスクが、枠を使っている実行を待つ印を答える。枠の数は見ない。
 *
 * 枠を使っている実行と重なれば、その理由の印を返す。
 * レビューは、同じ PR を直す作業が、枠のせいで始められずに待っていても、待つ(`blockedPullRequests`)。
 * 先に始めると、すぐ動く先頭を、レビューしてしまうため。
 *
 * VM を使うタスクは、人が今頼んだ作業が VM の空きを待っている間も、待つ(`dockerIsClaimed`)。
 *
 * @param input `candidate` はタスクの材料。`occupied` は枠を使っている実行。`blockedPullRequests` は、始められずに待つ作業が直す PR。
 *   `dockerClaimed` は、人が今頼んだ作業が、VM の空きを待っているか。
 *   `writeLimit` は、同じリポジトリで同時に書ける実行の数(`parallelWrites`)。`dockerLimit` は、同時に VM を使える実行の数(`parallelDockerRuns`)。`dockerProblem` は、VM を使う準備の不足。足りていれば null。
 * @returns 付ける印。待たなければ undefined。
 */
export function occupancyWaitOf(input: {
  readonly candidate: PlacementCandidate;
  readonly occupied: readonly OccupyingRun[];
  readonly writeLimit: number;
  readonly dockerLimit: number;
  readonly dockerProblem: DockerProblem | null;
  readonly blockedPullRequests: readonly PullRequestRef[];
  readonly dockerClaimed: boolean;
}): PlacementWait | undefined {
  const block =
    placementBlock(input) ??
    (input.dockerClaimed && input.candidate.usesDocker
      ? "docker_busy"
      : undefined);
  // VM の待ちは、ほかの重なりがなくなってから言う。
  if (
    (block === undefined || block === "docker_busy") &&
    heldByBlockedWork(input.candidate, input.blockedPullRequests)
  ) {
    return "pull_request_busy";
  }
  return block === undefined ? undefined : waitOf(block);
}
