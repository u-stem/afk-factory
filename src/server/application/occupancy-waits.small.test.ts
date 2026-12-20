import { describe, expect, test } from "bun:test";

import {
  applyOccupancyMarks,
  blockedPullRequests,
  occupancyWaitOf,
  startableWork,
  waitOf,
} from "@/server/application/occupancy-waits";
import { createStartBlocks } from "@/server/application/start-blocks";
import type {
  OccupyingRun,
  PlacementBlock,
  PlacementCandidate,
  PullRequestRef,
} from "@/server/domain/run-occupancy";

const WEB = { githubId: "R_web", fullName: "acme/web" };
const SEVEN: PullRequestRef = { repository: WEB, number: 7 };

function placement(
  overrides: Partial<PlacementCandidate> = {},
): PlacementCandidate {
  return {
    writes: true,
    repository: WEB,
    workTreeOwnerId: null,
    pullRequest: null,
    ...overrides,
  };
}

function work(
  workItemId: string,
  options: {
    humanAsked?: boolean;
    block?: PlacementBlock;
    pullRequest?: PullRequestRef | null;
  } = {},
) {
  return {
    workItemId,
    humanAsked: options.humanAsked ?? true,
    placement: placement({ pullRequest: options.pullRequest ?? null }),
    block: options.block,
  };
}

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

describe("waitOf", () => {
  test.each([
    ["repository_busy", "repository_busy"],
    ["worktree_in_use", "repository_busy"],
    ["pull_request_busy", "pull_request_busy"],
  ] as const)("names the wait of %s", (block, expected) => {
    expect(waitOf(block)).toBe(expected);
  });
});

describe("startableWork", () => {
  test("keeps the work that nothing holds back", () => {
    expect(startableWork([work("a")], "human_asked")).toHaveLength(1);
  });

  test("drops the work that the occupancy holds back", () => {
    expect(
      startableWork([work("a", { block: "repository_busy" })], "all"),
    ).toEqual([]);
  });

  test("drops the work that nobody asked for in the human scope", () => {
    expect(
      startableWork([work("a", { humanAsked: false })], "human_asked"),
    ).toEqual([]);
  });

  test("keeps the work that nobody asked for in the whole scope", () => {
    expect(
      startableWork([work("a", { humanAsked: false })], "all"),
    ).toHaveLength(1);
  });
});

describe("blockedPullRequests", () => {
  test("lists the pull requests of the work that the occupancy holds back", () => {
    expect(
      blockedPullRequests([
        work("a", { block: "repository_busy", pullRequest: SEVEN }),
      ]),
    ).toEqual([SEVEN]);
  });

  test("leaves out the work that can start", () => {
    expect(blockedPullRequests([work("a", { pullRequest: SEVEN })])).toEqual(
      [],
    );
  });

  test("leaves out the work without a pull request", () => {
    expect(
      blockedPullRequests([work("a", { block: "repository_busy" })]),
    ).toEqual([]);
  });
});

describe("applyOccupancyMarks", () => {
  test("marks the work that the occupancy holds back", () => {
    const blocks = createStartBlocks();

    applyOccupancyMarks(blocks, [work("a", { block: "repository_busy" })]);

    expect(blocks.reasonOf("a")).toBe("repository_busy");
  });

  test("marks the work that waits for a pull request", () => {
    const blocks = createStartBlocks();

    applyOccupancyMarks(blocks, [work("a", { block: "pull_request_busy" })]);

    expect(blocks.reasonOf("a")).toBe("pull_request_busy");
  });

  test("takes the mark off the work that can start now", () => {
    const blocks = createStartBlocks();
    blocks.setWait("a", "repository_busy");

    applyOccupancyMarks(blocks, [work("a")]);

    expect(blocks.reasonOf("a")).toBeUndefined();
  });

  test("keeps the check mark of the work that can start now", () => {
    const blocks = createStartBlocks();
    blocks.set("a", { reason: "no_push", repository: "acme/web" });

    applyOccupancyMarks(blocks, [work("a")]);

    expect(blocks.reasonOf("a")).toBe("no_push");
  });

  test("leaves a wait of another kind alone", () => {
    const blocks = createStartBlocks();
    blocks.setWait("a", "ci_running");

    applyOccupancyMarks(blocks, [work("a")]);

    expect(blocks.reasonOf("a")).toBe("ci_running");
  });
});

describe("occupancyWaitOf", () => {
  test("gives no wait when nothing is in the way", () => {
    expect(
      occupancyWaitOf({
        candidate: placement(),
        occupied: [],
        blockedPullRequests: [],
      }),
    ).toBeUndefined();
  });

  test("waits for a writer of the same repository", () => {
    expect(
      occupancyWaitOf({
        candidate: placement(),
        occupied: [occupying()],
        blockedPullRequests: [],
      }),
    ).toBe("repository_busy");
  });

  test("waits for a fix that is held back and reads the same pull request", () => {
    expect(
      occupancyWaitOf({
        candidate: placement({ writes: false, pullRequest: SEVEN }),
        occupied: [],
        blockedPullRequests: [SEVEN],
      }),
    ).toBe("pull_request_busy");
  });

  test("lets a review start when no fix is held back", () => {
    expect(
      occupancyWaitOf({
        candidate: placement({ writes: false, pullRequest: SEVEN }),
        occupied: [],
        blockedPullRequests: [],
      }),
    ).toBeUndefined();
  });
});
