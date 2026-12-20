import { describe, expect, test } from "bun:test";

import {
  heldByBlockedWork,
  occupancyBlock,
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
    ...overrides,
  };
}

describe("occupancyBlock", () => {
  test("lets a candidate start when nothing is running", () => {
    expect(
      occupancyBlock({ candidate: candidate(), occupied: [], parallelRuns: 1 }),
    ).toBeUndefined();
  });

  test("says there is no free slot when the runs fill the slots", () => {
    expect(
      occupancyBlock({
        candidate: candidate({ repository: API }),
        occupied: [occupying()],
        parallelRuns: 1,
      }),
    ).toBe("slots_full");
  });

  test("keeps a run over the slots from freeing one when the setting was lowered", () => {
    expect(
      occupancyBlock({
        candidate: candidate({ repository: API }),
        occupied: [
          occupying({ runId: "a", workTreeOwnerId: "a" }),
          occupying({ runId: "b", workTreeOwnerId: "b", repository: API }),
          occupying({ runId: "c", workTreeOwnerId: "c" }),
        ],
        parallelRuns: 1,
      }),
    ).toBe("slots_full");
  });

  test("lets a candidate start in a free slot", () => {
    expect(
      occupancyBlock({
        candidate: candidate({ repository: API }),
        occupied: [occupying()],
        parallelRuns: 2,
      }),
    ).toBeUndefined();
  });

  test("reports the slots before the other reasons", () => {
    expect(
      occupancyBlock({
        candidate: candidate(),
        occupied: [occupying()],
        parallelRuns: 1,
      }),
    ).toBe("slots_full");
  });

  test("reports the repository when a slot is free", () => {
    expect(
      occupancyBlock({
        candidate: candidate(),
        occupied: [occupying()],
        parallelRuns: 2,
      }),
    ).toBe("repository_busy");
  });
});

describe("placementBlock", () => {
  test("blocks a writer while another writer works in the same repository", () => {
    expect(
      placementBlock({ candidate: candidate(), occupied: [occupying()] }),
    ).toBe("repository_busy");
  });

  test("lets a writer start in another repository", () => {
    expect(
      placementBlock({
        candidate: candidate({ repository: API }),
        occupied: [occupying()],
      }),
    ).toBeUndefined();
  });

  test("lets a reader start in a repository that a writer works in", () => {
    expect(
      placementBlock({
        candidate: candidate({ writes: false }),
        occupied: [occupying()],
      }),
    ).toBeUndefined();
  });

  test("lets a writer start beside a reader of the same repository", () => {
    expect(
      placementBlock({
        candidate: candidate(),
        occupied: [occupying({ writes: false })],
      }),
    ).toBeUndefined();
  });

  test("matches the repository by the GitHub id when the names differ in case", () => {
    expect(
      placementBlock({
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
        candidate: candidate(),
        occupied: [occupying({ repository: null })],
      }),
    ).toBe("repository_busy");
  });

  test("blocks a writer of an unknown repository while any writer works", () => {
    expect(
      placementBlock({
        candidate: candidate({ repository: null }),
        occupied: [occupying({ repository: API })],
      }),
    ).toBe("repository_busy");
  });

  test("lets a reader of an unknown repository start", () => {
    expect(
      placementBlock({
        candidate: candidate({ writes: false, repository: null }),
        occupied: [occupying({ repository: null })],
      }),
    ).toBeUndefined();
  });

  test("blocks a review while a writer works on its pull request", () => {
    expect(
      placementBlock({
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
        candidate: candidate({ writes: false, workTreeOwnerId: null }),
        occupied: [occupying()],
      }),
    ).toBeUndefined();
  });

  test("reports the worktree before the repository", () => {
    expect(
      placementBlock({
        candidate: candidate({ workTreeOwnerId: "run-1" }),
        occupied: [occupying()],
      }),
    ).toBe("worktree_in_use");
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
