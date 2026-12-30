import { describe, expect, test } from "bun:test";

import {
  heldByBlockedWork,
  type OccupyingRun,
  placementBlock,
  type PlacementCandidate,
} from "@/server/domain/run-occupancy";

const WEB = { githubId: "R_web", fullName: "acme/web" };
const API = { githubId: "R_api", fullName: "acme/api" };

function occupying(overrides: Partial<OccupyingRun> = {}): OccupyingRun {
  return {
    runId: "run-1",
    writes: true,
    repository: WEB,
    workTreeOwnerId: "run-1",
    pullRequest: null,
    usesDocker: false,
    ...overrides,
  };
}

function candidate(
  overrides: Partial<PlacementCandidate> = {},
): PlacementCandidate {
  return {
    writes: true,
    repository: WEB,
    workTreeOwnerId: "run-new",
    pullRequest: null,
    usesDocker: false,
    ...overrides,
  };
}

describe("placementBlock", () => {
  test("blocks a writer while another writer works in the same repository", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate(),
        occupied: [occupying()],
      }),
    ).toBe("repository_busy");
  });

  test("tells a writer that another writer works on the same pull request", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ pullRequest: { repository: WEB, number: 7 } }),
        occupied: [occupying({ pullRequest: { repository: WEB, number: 7 } })],
      }),
    ).toBe("pull_request_busy");
  });

  test("tells a writer the limit while another writer works on another pull request", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ pullRequest: { repository: WEB, number: 7 } }),
        occupied: [occupying({ pullRequest: { repository: WEB, number: 8 } })],
      }),
    ).toBe("repository_busy");
  });

  test("lets a writer start in another repository", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ repository: API }),
        occupied: [occupying()],
      }),
    ).toBeUndefined();
  });

  test("lets a reader start in a repository that a writer works in", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ writes: false }),
        occupied: [occupying()],
      }),
    ).toBeUndefined();
  });

  test("lets a writer start beside a reader of the same repository", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate(),
        occupied: [occupying({ writes: false })],
      }),
    ).toBeUndefined();
  });

  test("matches the repository by the GitHub id when the names differ in case", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({
          repository: { githubId: "R_web", fullName: "Acme/Web" },
        }),
        occupied: [occupying()],
      }),
    ).toBe("repository_busy");
  });

  test("matches the repository by the GitHub id after a rename", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({
          repository: { githubId: "R_web", fullName: "acme/storefront" },
        }),
        occupied: [occupying()],
      }),
    ).toBe("repository_busy");
  });

  test("tells two repositories with the same name apart by the GitHub id", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({
          repository: { githubId: "R_other", fullName: "acme/web" },
        }),
        occupied: [occupying()],
      }),
    ).toBeUndefined();
  });

  test("matches the repository by the name without case when an id is missing", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({
          repository: { githubId: null, fullName: "ACME/web" },
        }),
        occupied: [occupying()],
      }),
    ).toBe("repository_busy");
  });

  test("blocks a writer while a writer of an unknown repository works", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate(),
        occupied: [occupying({ repository: null })],
      }),
    ).toBe("repository_busy");
  });

  test("blocks a writer of an unknown repository while any writer works", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ repository: null }),
        occupied: [occupying({ repository: API })],
      }),
    ).toBe("repository_busy");
  });

  test("lets a reader of an unknown repository start", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ writes: false, repository: null }),
        occupied: [occupying({ repository: null })],
      }),
    ).toBeUndefined();
  });

  test("blocks a review while a writer works on its pull request", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({
          writes: false,
          pullRequest: { repository: WEB, number: 7 },
        }),
        occupied: [
          occupying({
            repository: API,
            pullRequest: { repository: WEB, number: 7 },
          }),
        ],
      }),
    ).toBe("pull_request_busy");
  });

  test("blocks a writer while a review reads its pull request", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({
          repository: API,
          pullRequest: { repository: WEB, number: 7 },
        }),
        occupied: [
          occupying({
            writes: false,
            pullRequest: { repository: WEB, number: 7 },
          }),
        ],
      }),
    ).toBe("pull_request_busy");
  });

  test("lets a review start beside a writer of another pull request", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({
          writes: false,
          pullRequest: { repository: WEB, number: 7 },
        }),
        occupied: [occupying({ pullRequest: { repository: WEB, number: 8 } })],
      }),
    ).toBeUndefined();
  });

  test("lets a review start beside a writer of the same number in another repository", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({
          writes: false,
          pullRequest: { repository: WEB, number: 7 },
        }),
        occupied: [occupying({ pullRequest: { repository: API, number: 7 } })],
      }),
    ).toBeUndefined();
  });

  test("lets a writer without a pull request start beside a review", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ repository: API }),
        occupied: [
          occupying({
            writes: false,
            pullRequest: { repository: WEB, number: 7 },
          }),
        ],
      }),
    ).toBeUndefined();
  });

  test("lets two reviews of one pull request start together", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({
          writes: false,
          pullRequest: { repository: WEB, number: 7 },
        }),
        occupied: [
          occupying({
            writes: false,
            pullRequest: { repository: WEB, number: 7 },
          }),
        ],
      }),
    ).toBeUndefined();
  });

  test("blocks a candidate whose worktree owner is in use", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({
          writes: false,
          workTreeOwnerId: "run-1",
        }),
        occupied: [occupying()],
      }),
    ).toBe("worktree_in_use");
  });

  test("never finds the worktree of a new run in use", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ writes: false, workTreeOwnerId: null }),
        occupied: [occupying()],
      }),
    ).toBeUndefined();
  });

  test("reports the worktree before the repository", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ workTreeOwnerId: "run-1" }),
        occupied: [occupying()],
      }),
    ).toBe("worktree_in_use");
  });
});

describe("placementBlock with two writers per repository", () => {
  test("lets a second writer start in the same repository", () => {
    expect(
      placementBlock({
        writeLimit: 2,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ pullRequest: { repository: WEB, number: 8 } }),
        occupied: [occupying({ pullRequest: { repository: WEB, number: 7 } })],
      }),
    ).toBeUndefined();
  });

  test("blocks a third writer in the same repository", () => {
    expect(
      placementBlock({
        writeLimit: 2,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate(),
        occupied: [
          occupying(),
          occupying({ runId: "run-2", workTreeOwnerId: "run-2" }),
        ],
      }),
    ).toBe("repository_busy");
  });

  test("counts only the writers of the same repository", () => {
    expect(
      placementBlock({
        writeLimit: 2,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate(),
        occupied: [
          occupying(),
          occupying({
            runId: "run-2",
            workTreeOwnerId: "run-2",
            repository: API,
          }),
          occupying({
            runId: "run-3",
            workTreeOwnerId: "run-3",
            writes: false,
          }),
        ],
      }),
    ).toBeUndefined();
  });

  test("counts a writer of an unknown repository against every repository", () => {
    expect(
      placementBlock({
        writeLimit: 2,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate(),
        occupied: [
          occupying(),
          occupying({
            runId: "run-2",
            workTreeOwnerId: "run-2",
            repository: null,
          }),
        ],
      }),
    ).toBe("repository_busy");
  });

  test("blocks a writer while another writer works on the same pull request", () => {
    expect(
      placementBlock({
        writeLimit: 2,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ pullRequest: { repository: WEB, number: 7 } }),
        occupied: [occupying({ pullRequest: { repository: WEB, number: 7 } })],
      }),
    ).toBe("pull_request_busy");
  });

  test("tells the same pull request before the limit of writers", () => {
    expect(
      placementBlock({
        writeLimit: 2,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ pullRequest: { repository: WEB, number: 7 } }),
        occupied: [
          occupying({ pullRequest: { repository: WEB, number: 7 } }),
          occupying({
            runId: "run-2",
            workTreeOwnerId: "run-2",
            pullRequest: { repository: WEB, number: 8 },
          }),
        ],
      }),
    ).toBe("pull_request_busy");
  });

  test("still blocks a writer while a review reads its pull request", () => {
    expect(
      placementBlock({
        writeLimit: 2,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ pullRequest: { repository: WEB, number: 7 } }),
        occupied: [
          occupying({
            writes: false,
            pullRequest: { repository: WEB, number: 7 },
          }),
        ],
      }),
    ).toBe("pull_request_busy");
  });

  test("still blocks a run whose worktree owner works", () => {
    expect(
      placementBlock({
        writeLimit: 2,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ workTreeOwnerId: "run-1" }),
        occupied: [occupying()],
      }),
    ).toBe("worktree_in_use");
  });
});

describe("placementBlock of runs that use Docker", () => {
  const apart = { repository: API, usesDocker: true };

  test.each([
    ["blocks a run while the limit is reached", 1, true, "docker_busy"],
    ["lets a run start under the limit", 2, true, undefined],
    ["counts only the runs that use Docker", 1, false, undefined],
  ] as const)("%s", (_name, dockerLimit, usesDocker, expected) => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit,
        dockerProblem: null,
        candidate: candidate(apart),
        occupied: [occupying({ usesDocker })],
      }),
    ).toBe(expected);
  });

  test("lets a run without Docker start next to one that uses it", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: candidate({ repository: API }),
        occupied: [occupying({ usesDocker: true })],
      }),
    ).toBeUndefined();
  });

  // 人が直すまで始まらないので、ひとりでに解ける待ちより先に言う。
  test("tells the missing preparation before the other blocks", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: "docker_not_ready",
        candidate: candidate({ usesDocker: true }),
        occupied: [occupying({ usesDocker: true })],
      }),
    ).toBe("docker_not_ready");
  });

  test("does not ask a run without Docker for the preparation", () => {
    expect(
      placementBlock({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: "docker_not_ready",
        candidate: candidate(),
        occupied: [],
      }),
    ).toBeUndefined();
  });
});

describe("heldByBlockedWork", () => {
  const SEVEN = { repository: WEB, number: 7 };

  test("holds a review while work on its pull request is blocked", () => {
    expect(
      heldByBlockedWork(candidate({ writes: false, pullRequest: SEVEN }), [
        SEVEN,
      ]),
    ).toBe(true);
  });

  test("does not hold a review of another pull request", () => {
    expect(
      heldByBlockedWork(candidate({ writes: false, pullRequest: SEVEN }), [
        { repository: WEB, number: 8 },
      ]),
    ).toBe(false);
  });

  test("does not hold a review whose pull request is unknown", () => {
    expect(
      heldByBlockedWork(candidate({ writes: false, pullRequest: null }), [
        SEVEN,
      ]),
    ).toBe(false);
  });

  test("does not hold a writer", () => {
    expect(
      heldByBlockedWork(candidate({ writes: true, pullRequest: SEVEN }), [
        SEVEN,
      ]),
    ).toBe(false);
  });
});
