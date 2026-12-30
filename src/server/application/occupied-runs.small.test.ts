import { describe, expect, test } from "bun:test";

import {
  describeRun,
  listOccupiedRuns,
  listOccupyingRuns,
  occupancyWaitOfFix,
  workTreeOwnerOf,
} from "@/server/application/occupied-runs";
import type { PullRequestTarget } from "@/server/application/ports/pull-request-intake-store";
import type { Run } from "@/server/application/ports/run-repository";
import { createRunFixture } from "@/server/application/run-fixture.test-support";
import type { DockerProblem } from "@/server/domain/start-blocker";
import type { WorkItemKind } from "@/server/domain/work-item";

type World = {
  /** 進行中の実行。 */
  readonly running?: readonly Run[];
  /** 進行中ではないが、流れが残っている実行。 */
  readonly draining?: readonly Run[];
  /** 流れが残っているが、行のない実行の ID。 */
  readonly orphans?: readonly string[];
  /** タスクの ID ごとの種別。ないタスクは、消えている。 */
  readonly kinds?: Readonly<Record<string, WorkItemKind>>;
  /** タスクの ID ごとの、レビューが読む PR。 */
  readonly pullRequests?: Readonly<Record<string, PullRequestTarget>>;
  /** VM を使う実行。`<リポジトリ> <作業のフォルダを持つ実行の ID>` の形。 */
  docker?: readonly string[];
  /** VM を使う準備の不足。 */
  readonly dockerProblem?: DockerProblem;
  /** もう作ってある VM の大きさ。作業のフォルダを持つ実行の ID ごと。 */
  readonly sandboxes?: Readonly<Record<string, number>>;
};

function reads(world: World) {
  const everyRun = [...(world.running ?? []), ...(world.draining ?? [])];
  return {
    runs: {
      listRunning: () => world.running ?? [],
      findById: (id: string) => everyRun.find((run) => run.id === id),
    },
    control: {
      activeRunIds: () => [
        ...(world.running ?? []).map((run) => run.id),
        ...(world.draining ?? []).map((run) => run.id),
        ...(world.orphans ?? []),
      ],
    },
    workItems: {
      findById: (id: string) => {
        const kind = world.kinds?.[id];
        return kind === undefined ? undefined : { id, kind };
      },
    },
    pullRequests: {
      findByWorkItem: (id: string) => world.pullRequests?.[id],
    },
    usesDocker: (repository: string, ownerId: string | null) =>
      world.docker?.includes(`${repository} ${ownerId}`) === true,
    dockerProblem: () => world.dockerProblem ?? null,
    sandboxes: {
      sharedByOf: (ownerId: string) => world.sandboxes?.[ownerId] ?? null,
    },
  };
}

const runFixture = createRunFixture(new Date("2026-12-03T09:00:00.000Z"));

const REVIEWED: PullRequestTarget = {
  id: "PR_1",
  repository: "acme/web",
  repositoryId: "R_web",
  number: 7,
  url: "https://github.com/acme/web/pull/7",
  headShaAtLabel: null,
  superseded: false,
  rereviewPending: null,
  relabelKept: false,
};

describe("listOccupiedRuns", () => {
  test("lists the running runs", () => {
    const run = runFixture();

    expect(
      listOccupiedRuns(reads({ running: [run] })).map((o) => o.runId),
    ).toEqual(["run-0"]);
  });

  test("lists a stopped run whose flow is still going", () => {
    const stopped = runFixture({ id: "run-1", result: "paused" });

    expect(
      listOccupiedRuns(reads({ draining: [stopped] })).map((o) => o.runId),
    ).toEqual(["run-1"]);
  });

  test("lists a run once when it is running and has a flow", () => {
    const run = runFixture();

    expect(listOccupiedRuns(reads({ running: [run] }))).toHaveLength(1);
  });

  test("keeps the row of a stopped run", () => {
    const stopped = runFixture({ id: "run-1", result: "paused" });

    expect(listOccupiedRuns(reads({ draining: [stopped] }))[0]?.run).toBe(
      stopped,
    );
  });

  test("lists a flow whose run has no row, without a row", () => {
    expect(listOccupiedRuns(reads({ orphans: ["run-9"] }))).toEqual([
      { runId: "run-9", run: undefined },
    ]);
  });

  test("lists nothing when nothing runs", () => {
    expect(listOccupiedRuns(reads({}))).toEqual([]);
  });
});

describe("workTreeOwnerOf", () => {
  test("is the run that owns the worktree of a run that continues another", () => {
    const run = runFixture({ id: "run-2", continuesRunId: "run-1" });

    expect(workTreeOwnerOf({ runId: "run-2", run })).toBe("run-1");
  });

  test("is the run itself when it has no row", () => {
    expect(workTreeOwnerOf({ runId: "run-9", run: undefined })).toBe("run-9");
  });
});

describe("describeRun", () => {
  test("describes an implementation run as a writer of its repository", () => {
    const run = runFixture();

    expect(describeRun(reads({ kinds: { "item-0": "feature" } }), run)).toEqual(
      {
        writes: true,
        repository: { githubId: "R_web", fullName: "acme/web" },
        workTreeOwnerId: "run-0",
        pullRequest: null,
        usesDocker: false,
        sandboxSharedBy: null,
      },
    );
  });

  test("describes the pull request that a writing run made", () => {
    const run = runFixture({ prNumber: 7 });

    expect(
      describeRun(reads({ kinds: { "item-0": "feature" } }), run).pullRequest,
    ).toEqual({
      repository: { githubId: "R_web", fullName: "acme/web" },
      number: 7,
    });
  });

  test("describes a setup run as a writer", () => {
    expect(
      describeRun(reads({ kinds: { "item-0": "setup" } }), runFixture()).writes,
    ).toBe(true);
  });

  test("describes an investigation run as a reader without a pull request", () => {
    expect(
      describeRun(
        reads({ kinds: { "item-0": "investigation" } }),
        runFixture(),
      ),
    ).toMatchObject({ writes: false, pullRequest: null });
  });

  test("describes a review run by the pull request it reads", () => {
    expect(
      describeRun(
        reads({
          kinds: { "item-0": "review" },
          pullRequests: { "item-0": REVIEWED },
        }),
        runFixture(),
      ),
    ).toMatchObject({
      writes: false,
      pullRequest: {
        repository: { githubId: "R_web", fullName: "acme/web" },
        number: 7,
      },
    });
  });

  test("describes a review run without a recorded pull request as one without a pull request", () => {
    expect(
      describeRun(reads({ kinds: { "item-0": "review" } }), runFixture())
        .pullRequest,
    ).toBeNull();
  });

  test("keeps the owner of the worktree of a revision run", () => {
    const run = runFixture({ id: "run-3", continuesRunId: "run-1" });

    expect(
      describeRun(reads({ kinds: { "item-0": "feature" } }), run)
        .workTreeOwnerId,
    ).toBe("run-1");
  });

  test("describes a run whose repository has no id by its name", () => {
    const run = runFixture({ repositoryId: null });

    expect(
      describeRun(reads({ kinds: { "item-0": "feature" } }), run).repository,
    ).toEqual({ githubId: null, fullName: "acme/web" });
  });

  test("treats a run whose item is gone as a writer of an unknown repository", () => {
    expect(describeRun(reads({}), runFixture())).toEqual({
      writes: true,
      repository: null,
      workTreeOwnerId: "run-0",
      pullRequest: null,
      usesDocker: false,
      sandboxSharedBy: null,
    });
  });

  test.each(["feature", undefined] as const)(
    "asks by the owner of the worktree whether a run of a %s uses Docker",
    (kind) => {
      const run = runFixture({ id: "run-3", continuesRunId: "run-1" });
      const kinds = kind === undefined ? {} : { "item-0": kind };

      expect(
        describeRun(reads({ kinds, docker: ["acme/web run-1"] }), run)
          .usesDocker,
      ).toBe(true);
    },
  );
});

// 設定をこれから書くので、リポジトリの設定からは分からない。
describe("describeRun of a setup item", () => {
  test.each([true, false])("uses Docker as the item chose (%p)", (docker) => {
    const deps = {
      ...reads({}),
      workItems: { findById: () => ({ kind: "setup", docker }) as const },
    };

    expect(describeRun(deps, runFixture()).usesDocker).toBe(docker);
  });
});

test.each(["feature", undefined] as const)(
  "describes the size of the sandbox that a run of a %s has",
  (kind) => {
    const run = runFixture({ id: "run-3", continuesRunId: "run-1" });
    const kinds = kind === undefined ? {} : { "item-0": kind };

    expect(
      describeRun(reads({ kinds, sandboxes: { "run-1": 2 } }), run)
        .sandboxSharedBy,
    ).toBe(2);
  },
);

describe("listOccupyingRuns", () => {
  test("adds the id of the run to what it describes", () => {
    const run = runFixture();

    expect(
      listOccupyingRuns(
        reads({ running: [run], kinds: { "item-0": "feature" } }),
      ),
    ).toEqual([
      {
        runId: "run-0",
        writes: true,
        repository: { githubId: "R_web", fullName: "acme/web" },
        workTreeOwnerId: "run-0",
        pullRequest: null,
        usesDocker: false,
        sandboxSharedBy: null,
      },
    ]);
  });

  test("treats a flow without a row as a writer of an unknown repository", () => {
    expect(listOccupyingRuns(reads({ orphans: ["run-9"] }))).toEqual([
      {
        runId: "run-9",
        writes: true,
        repository: null,
        workTreeOwnerId: "run-9",
        pullRequest: null,
        usesDocker: true,
        sandboxSharedBy: null,
      },
    ]);
  });
});

describe("occupancyWaitOfFix", () => {
  const ORIGIN = runFixture({ id: "run-1", workItemId: "item-1", prNumber: 7 });
  const OTHER = runFixture({ id: "run-2", workItemId: "item-2", prNumber: 8 });
  const waitOf = (kind: WorkItemKind | null, parallelWrites: 1 | 2 = 1) =>
    occupancyWaitOfFix(
      reads({
        running: kind === null ? [] : [OTHER],
        kinds: { "item-1": "feature", "item-2": kind ?? "feature" },
        pullRequests: { "item-2": REVIEWED },
      }),
      ORIGIN,
      { parallelWrites, parallelDockerRuns: 1 },
    );

  test("waits for a run that writes to the same repository, up to the limit", () => {
    expect([waitOf("feature", 1), waitOf("feature", 2)]).toEqual([
      "repository_busy",
      undefined,
    ]);
  });

  test("waits for a review of the same pull request that runs", () => {
    expect(waitOf("review")).toBe("pull_request_busy");
  });

  test("waits for a run that uses Docker, up to the limit", () => {
    const docker = ["acme/web run-1", "acme/web run-2"];
    const waitUnder = (parallelDockerRuns: 1 | 2) =>
      occupancyWaitOfFix(
        reads({
          running: [OTHER],
          kinds: { "item-1": "feature", "item-2": "feature" },
          docker,
        }),
        ORIGIN,
        { parallelWrites: 2, parallelDockerRuns },
      );

    expect([waitUnder(1), waitUnder(2)]).toEqual(["docker_busy", undefined]);
  });

  test("waits for the preparation of Docker", () => {
    expect(
      occupancyWaitOfFix(
        reads({
          kinds: { "item-1": "feature" },
          docker: ["acme/web run-1"],
          dockerProblem: "docker_not_ready",
        }),
        ORIGIN,
        { parallelWrites: 1, parallelDockerRuns: 1 },
      ),
    ).toBe("docker_not_ready");
  });

  test("waits for nothing while no run takes a slot", () => {
    expect(waitOf(null)).toBeUndefined();
  });
});
