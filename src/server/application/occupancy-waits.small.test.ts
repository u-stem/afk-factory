import { describe, expect, test } from "bun:test";

import {
  applyOccupancyMarks,
  blockedPullRequests,
  dockerIsClaimed,
  dropStaleOccupancyMarks,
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
    usesDocker: false,
    sandboxSharedBy: null,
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
    usesDocker: false,
    sandboxSharedBy: null,
    ...overrides,
  };
}

describe("waitOf", () => {
  test.each([
    ["repository_busy", "repository_busy"],
    ["worktree_in_use", "repository_busy"],
    ["pull_request_busy", "pull_request_busy"],
    ["docker_busy", "docker_busy"],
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

    applyOccupancyMarks(
      blocks,
      [work("a", { block: "repository_busy" })],
      new Set(),
    );

    expect(blocks.reasonOf("a")).toBe("repository_busy");
  });

  test("marks the work that waits for a pull request", () => {
    const blocks = createStartBlocks();

    applyOccupancyMarks(
      blocks,
      [work("a", { block: "pull_request_busy" })],
      new Set(),
    );

    expect(blocks.reasonOf("a")).toBe("pull_request_busy");
  });

  test("takes the mark off the work that can start now", () => {
    const blocks = createStartBlocks();
    blocks.setWait("a", "repository_busy");

    applyOccupancyMarks(blocks, [work("a")], new Set());

    expect(blocks.reasonOf("a")).toBeUndefined();
  });

  test("keeps the check mark of the work that can start now", () => {
    const blocks = createStartBlocks();
    blocks.set("a", { reason: "no_push", repository: "acme/web" });

    applyOccupancyMarks(blocks, [work("a")], new Set());

    expect(blocks.reasonOf("a")).toBe("no_push");
  });

  test("leaves a wait of another kind alone", () => {
    const blocks = createStartBlocks();
    blocks.setWait("a", "ci_running");

    applyOccupancyMarks(blocks, [work("a")], new Set());

    expect(blocks.reasonOf("a")).toBe("ci_running");
  });
});

describe("applyOccupancyMarks and the items that it kept", () => {
  test("keeps the item that the occupancy holds back", () => {
    const kept = new Set<string>();

    applyOccupancyMarks(
      createStartBlocks(),
      [work("a", { block: "repository_busy" })],
      kept,
    );

    expect([...kept]).toEqual(["a"]);
  });

  test("drops the item that can start now", () => {
    const kept = new Set(["a"]);

    applyOccupancyMarks(createStartBlocks(), [work("a")], kept);

    expect([...kept]).toEqual([]);
  });
});

describe("dropStaleOccupancyMarks", () => {
  test("takes the mark off an item that was not checked", () => {
    const blocks = createStartBlocks();
    blocks.setWait("a", "repository_busy");

    dropStaleOccupancyMarks(blocks, new Set());

    expect(blocks.reasonOf("a")).toBeUndefined();
  });

  test("takes the mark of a pull request off an item that was not checked", () => {
    const blocks = createStartBlocks();
    blocks.setWait("a", "pull_request_busy");

    dropStaleOccupancyMarks(blocks, new Set());

    expect(blocks.reasonOf("a")).toBeUndefined();
  });

  test("takes the mark of the missing preparation off an item that was not checked", () => {
    const blocks = createStartBlocks();
    blocks.setWait("a", "docker_not_ready");

    dropStaleOccupancyMarks(blocks, new Set());

    expect(blocks.reasonOf("a")).toBeUndefined();
  });

  test("keeps the mark of an item that was checked", () => {
    const blocks = createStartBlocks();
    blocks.setWait("a", "repository_busy");

    dropStaleOccupancyMarks(blocks, new Set(["a"]));

    expect(blocks.reasonOf("a")).toBe("repository_busy");
  });

  test("leaves a wait of another kind alone", () => {
    const blocks = createStartBlocks();
    blocks.setWait("a", "ci_running");

    dropStaleOccupancyMarks(blocks, new Set());

    expect(blocks.reasonOf("a")).toBe("ci_running");
  });

  test("leaves a check mark alone", () => {
    const blocks = createStartBlocks();
    blocks.set("a", { reason: "no_push", repository: "acme/web" });

    dropStaleOccupancyMarks(blocks, new Set());

    expect(blocks.reasonOf("a")).toBe("no_push");
  });
});

describe("dockerIsClaimed", () => {
  test.each([
    ["that a person asked for", { block: "docker_busy" }, true],
    ["of the factory", { block: "docker_busy", humanAsked: false }, false],
    ["that waits for something else", { block: "repository_busy" }, false],
    ["that can start", {}, false],
  ] as const)("looks at work %s", (_name, options, expected) => {
    expect(dockerIsClaimed([work("a", options)])).toBe(expected);
  });
});

describe("occupancyWaitOf", () => {
  test("gives no wait when nothing is in the way", () => {
    expect(
      occupancyWaitOf({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: placement(),
        occupied: [],
        blockedPullRequests: [],
        dockerClaimed: false,
      }),
    ).toBeUndefined();
  });

  test("waits for a writer of the same repository", () => {
    expect(
      occupancyWaitOf({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: placement(),
        occupied: [occupying()],
        blockedPullRequests: [],
        dockerClaimed: false,
      }),
    ).toBe("repository_busy");
  });

  test("waits for the preparation of Docker", () => {
    expect(
      occupancyWaitOf({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: "docker_login_missing",
        candidate: placement({ usesDocker: true }),
        occupied: [],
        blockedPullRequests: [],
        dockerClaimed: false,
      }),
    ).toBe("docker_login_missing");
  });

  test("waits for a fix that is held back and reads the same pull request", () => {
    expect(
      occupancyWaitOf({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: placement({ writes: false, pullRequest: SEVEN }),
        occupied: [],
        blockedPullRequests: [SEVEN],
        dockerClaimed: false,
      }),
    ).toBe("pull_request_busy");
  });

  test("tells of the held fix before the limit of Docker", () => {
    expect(
      occupancyWaitOf({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: placement({
          writes: false,
          pullRequest: SEVEN,
          usesDocker: true,
        }),
        occupied: [occupying({ usesDocker: true })],
        blockedPullRequests: [SEVEN],
        dockerClaimed: false,
      }),
    ).toBe("pull_request_busy");
  });

  // 人が頼んだ作業が VM の空きを待つ間に、新しいタスクが VM を取らないようにする。
  test.each([
    ["uses Docker", true, "docker_busy"],
    ["uses no Docker", false, undefined],
  ] as const)(
    "waits while work that a person asked for waits for Docker, if it %s",
    (_name, usesDocker, expected) => {
      expect(
        occupancyWaitOf({
          writeLimit: 1,
          dockerLimit: 2,
          dockerProblem: null,
          candidate: placement({ usesDocker }),
          occupied: [],
          blockedPullRequests: [],
          dockerClaimed: true,
        }),
      ).toBe(expected);
    },
  );

  test("lets a review start when no fix is held back", () => {
    expect(
      occupancyWaitOf({
        writeLimit: 1,
        dockerLimit: 1,
        dockerProblem: null,
        candidate: placement({ writes: false, pullRequest: SEVEN }),
        occupied: [],
        blockedPullRequests: [],
        dockerClaimed: false,
      }),
    ).toBeUndefined();
  });
});
