import type { DockerUse } from "@/server/application/docker-use";
import { occupancyWaitOf } from "@/server/application/occupancy-waits";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { RunSandboxRecords } from "@/server/application/ports/run-sandbox-records";
import type { RunControl } from "@/server/application/run-control";
import type { FactorySettings } from "@/server/domain/factory-settings";
import { workTreeOwnerId } from "@/server/domain/run";
import type {
  OccupyingRun,
  PlacementCandidate,
} from "@/server/domain/run-occupancy";
import type {
  DockerProblem,
  PlacementWait,
} from "@/server/domain/start-blocker";
import {
  setsUpDocker,
  type WorkItem,
  writesPullRequest,
} from "@/server/domain/work-item";

/** タスクの、重なりを決める値だけを読む口。`WorkItemRepository` が満たす。 */
type ItemKinds = {
  readonly findById: (
    id: string,
  ) => Pick<WorkItem, "kind" | "docker"> | undefined;
};

/**
 * 枠を使っている実行。`run` は実行の行で、流れだけが残って行がなければ undefined。
 */
export type OccupiedRun = {
  readonly runId: string;
  readonly run: Run | undefined;
};

/**
 * 枠を使っている実行を、重ねずに読む。
 *
 * 進行中の実行と、止めた後も流れが終わっていない実行の、両方である(`RunControl` の `activeRunIds`)。
 * 止めた流れは、git の手順を終えるまで、同じ worktree に触れ続けるので、枠を使っているとみなす。
 *
 * @param deps 進行中の実行と、実行の行を読む口と、動いている流れを読む口。
 * @returns 進行中の実行、止めた後も流れの残る実行の順。
 */
export function listOccupiedRuns(deps: {
  readonly runs: Pick<RunRepository, "listRunning" | "findById">;
  readonly control: Pick<RunControl, "activeRunIds">;
}): readonly OccupiedRun[] {
  const running = deps.runs
    .listRunning()
    .map((run): OccupiedRun => ({ runId: run.id, run }));
  const known = new Set(running.map((occupied) => occupied.runId));
  const stopped = deps.control
    .activeRunIds()
    .filter((runId) => !known.has(runId))
    .map((runId): OccupiedRun => ({ runId, run: deps.runs.findById(runId) }));
  return [...running, ...stopped];
}

/**
 * 枠を使っている実行が持つ worktree の、持ち主の実行の ID。
 *
 * 行がなければ、実行自身を持ち主とみなす。
 *
 * @param occupied 枠を使っている実行。
 */
export function workTreeOwnerOf(occupied: OccupiedRun): string {
  return occupied.run === undefined
    ? occupied.runId
    : workTreeOwnerId(occupied.run);
}

/** 実行の、重なりを決める材料を読む口。 */
type PlacementSources = {
  readonly workItems: ItemKinds;
  readonly pullRequests: Pick<PullRequestIntakeStore, "findByWorkItem">;
  /** 実行を閉じ込める VM を使うかの答え方(`createDockerUse`)。 */
  readonly usesDocker: DockerUse;
  /** もう作ってある VM の大きさの読み口。 */
  readonly sandboxes: Pick<RunSandboxRecords, "sharedByOf">;
};

/** 実行を今始めるとしたら何を待つかを、決めるのに要るもの。 */
type FixWaitSources = Parameters<typeof listOccupyingRuns>[0] & {
  /** VM を使う準備の不足。足りていれば null。 */
  readonly dockerProblem: () => DockerProblem | null;
};

/**
 * 実行の、重なりを決める材料を作る。
 *
 * 動いている実行にも、再開、続き、修正で始める実行にも使う。始める実行は、元の実行と同じ worktree と PR を使うので、元の実行から決める。
 * 書くか書かないかは、タスクの種別で決める(`writesPullRequest`)。レビューが読む PR は、PR の記録から読む。
 * タスクが消えていれば、リポジトリの分からない、書く実行として扱う。ほかの書く実行と重なる側に倒すため。
 *
 * @param deps 材料を読む口。
 * @param run 材料にする実行。
 */
export function describeRun(
  deps: PlacementSources,
  run: Run,
): Omit<OccupyingRun, "runId"> {
  const owner = workTreeOwnerId(run);
  const docker = {
    usesDocker: deps.usesDocker(run.repository, owner),
    sandboxSharedBy: deps.sandboxes.sharedByOf(owner),
  };
  const item = deps.workItems.findById(run.workItemId);
  if (item === undefined) {
    return {
      writes: true,
      repository: null,
      workTreeOwnerId: owner,
      pullRequest: null,
      ...docker,
    };
  }
  const repository = {
    githubId: run.repositoryId ?? null,
    fullName: run.repository,
  };
  const writes = writesPullRequest(item.kind);
  return {
    writes,
    repository,
    workTreeOwnerId: owner,
    pullRequest: writes
      ? run.prNumber === null
        ? null
        : { repository, number: run.prNumber }
      : pullRequestOf(deps, run.workItemId),
    ...docker,
    usesDocker: docker.usesDocker || setsUpDocker(item),
  };
}

/**
 * レビューのタスクが読む PR を、重なりを決める形で返す。
 *
 * @param deps PR の記録の読み口。
 * @param workItemId レビューのタスクの ID。
 * @returns PR。記録がなければ null。
 */
export function pullRequestOf(
  deps: {
    readonly pullRequests: Pick<PullRequestIntakeStore, "findByWorkItem">;
  },
  workItemId: string,
): PlacementCandidate["pullRequest"] {
  const target = deps.pullRequests.findByWorkItem(workItemId);
  return target === undefined
    ? null
    : {
        repository: {
          githubId: target.repositoryId,
          fullName: target.repository,
        },
        number: target.number,
      };
}

/**
 * 枠を使っている実行を、重なりを決める材料(`OccupyingRun`)にして返す。
 *
 * 行のない実行は、VM を使うものとして扱う。上限を超えて VM を動かさない側に倒すため。
 *
 * @param deps 枠を使っている実行と、実行の材料を読む口。
 */
export function listOccupyingRuns(
  deps: PlacementSources & {
    readonly runs: Pick<RunRepository, "listRunning" | "findById">;
    readonly control: Pick<RunControl, "activeRunIds">;
  },
): readonly OccupyingRun[] {
  return listOccupiedRuns(deps).map(({ runId, run }) =>
    run === undefined
      ? {
          runId,
          writes: true,
          repository: null,
          workTreeOwnerId: runId,
          pullRequest: null,
          usesDocker: true,
          sandboxSharedBy: deps.sandboxes.sharedByOf(runId),
        }
      : { runId, ...describeRun(deps, run) },
  );
}

/**
 * 実行の PR を直す修正を今始めるとしたら、枠を使っている実行の何を待つかを答える。何も書かず、印も付けない。
 *
 * 着手の確かめが印を付けるのは、着手の候補だけである。候補でない依頼について、候補になったときの答えを知るのに使う。
 *
 * @param deps 枠を使っている実行と、実行の材料を読む口。
 * @param origin PR を作った実行。
 * @param limits 同じリポジトリで同時に書ける実行の数と、同時に VM を使える実行の数。
 * @returns 着手の確かめが付けるのと同じ印。重ならなければ undefined。
 */
export function occupancyWaitOfFix(
  deps: FixWaitSources,
  origin: Run,
  limits: Pick<FactorySettings, "parallelWrites" | "parallelDockerRuns">,
): PlacementWait | undefined {
  return occupancyWaitOf({
    candidate: describeRun(deps, origin),
    occupied: listOccupyingRuns(deps),
    writeLimit: limits.parallelWrites,
    dockerLimit: limits.parallelDockerRuns,
    dockerProblem: deps.dockerProblem(),
    blockedPullRequests: [],
    dockerClaimed: false,
  });
}
