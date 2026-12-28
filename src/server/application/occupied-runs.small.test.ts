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
    });
  });
});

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
      },
    ]);
  });
});

describe("occupancyWaitOfFix", () => {
  const ORIGIN = runFixture({ id: "run-1", workItemId: "item-1", prNumber: 7 });
  const OTHER = runFixture({ id: "run-2", workItemId: "item-2", prNumber: 8 });
  const waitOf = (kind: WorkItemKind | null, writeLimit = 1) =>
    occupancyWaitOfFix(
      reads({
        running: kind === null ? [] : [OTHER],
        kinds: { "item-1": "feature", "item-2": kind ?? "feature" },
        pullRequests: { "item-2": REVIEWED },
      }),
      ORIGIN,
      writeLimit,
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

  test("waits for nothing while no run takes a slot", () => {
    expect(waitOf(null)).toBeUndefined();
  });
});
