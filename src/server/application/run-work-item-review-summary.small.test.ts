import { describe, expect, test } from "bun:test";

import type {
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import {
  fakeContext,
  NO_GIT,
} from "@/server/application/run-work-item-context.test-support";
import { readReviewChangeSummary } from "@/server/application/run-work-item-review-summary";

const NOW = new Date("2026-12-13T09:00:00.000Z");
const DEFAULT_SHA = "d".repeat(40);
const RELEASE_SHA = "e".repeat(40);
const MERGE_BASE = "f".repeat(40);
const HEAD = "b".repeat(40);

const TARGET = {
  baseRefName: "trunk",
  defaultBranch: "trunk",
  defaultSha: DEFAULT_SHA,
  headSha: HEAD,
  protectedPaths: [],
};

function entry(
  path: string,
  counts: Pick<TreeDiffEntry, "added" | "deleted">,
  status: TreeDiffEntry["status"] = "M",
  modes: Pick<TreeDiffEntry, "oldMode" | "newMode"> = {
    oldMode: "100644",
    newMode: "100644",
  },
): TreeDiffEntry {
  return { status, path, ...modes, oldOid: null, newOid: null, ...counts };
}

const DIFF: readonly TreeDiffEntry[] = [
  entry("src/cache.ts", { added: 10, deleted: 2 }),
  entry("package.json", { added: 1, deleted: 1 }),
  entry("docs/guide.md", { added: 3, deleted: 0 }, "A"),
  entry("logo.png", { added: null, deleted: null }, "M"),
  entry("src/cache.test.ts", { added: 0, deleted: 30 }, "D"),
];

type Options = {
  diff?: readonly TreeDiffEntry[];
  mergeBase?: string | undefined;
  synced?: { ok: true; branchHead?: string } | { ok: false; detail: string };
  symlinks?: readonly { path: string }[];
  treeDiffFails?: boolean;
};

function setUp(options: Options = {}) {
  const calls: string[] = [];
  const logged: unknown[] = [];
  const git: GitWorkspace = {
    ...NO_GIT,
    sync: async (_repository, branch) => {
      calls.push(`sync ${branch}`);
      const synced = options.synced ?? { ok: true, branchHead: RELEASE_SHA };
      return synced.ok
        ? {
            defaultBranch: "trunk",
            sha: DEFAULT_SHA,
            ...synced,
          }
        : synced;
    },
    mergeBase: async (_repository, first, second) => {
      calls.push(`mergeBase ${first} ${second}`);
      return "mergeBase" in options ? options.mergeBase : MERGE_BASE;
    },
    treeDiff: async (_repository, from, to) => {
      calls.push(`treeDiff ${from} ${to}`);
      if (options.treeDiffFails === true) throw new Error("git failed");
      return options.diff ?? DIFF;
    },
    listSymlinks: async (_repository, sha) => {
      calls.push(`listSymlinks ${sha}`);
      return options.symlinks ?? [];
    },
  };
  const context = fakeContext(NOW, {
    deps: {
      git,
      logError: (message, error) => {
        logged.push([message, error]);
      },
    },
  });
  return { context, calls, logged };
}

describe("the change summary of a reviewed pull request", () => {
  test("measures the diff from the merge base to the reviewed head", async () => {
    const world = setUp();

    const summary = await readReviewChangeSummary(world.context, TARGET);

    expect(summary).toEqual({
      fileCount: 5,
      addedLines: 14,
      deletedLines: 33,
      binaryFileCount: 1,
      flags: [
        { kind: "test_deleted", count: 1 },
        { kind: "dependencies", count: 1 },
      ],
    });
  });

  test("reads the diff between the merge base and the head", async () => {
    const world = setUp();

    await readReviewChangeSummary(world.context, TARGET);

    expect(world.calls).toContain(`treeDiff ${MERGE_BASE} ${HEAD}`);
  });

  test("takes the tip of the default branch from the preparation without a new fetch", async () => {
    const world = setUp();

    await readReviewChangeSummary(world.context, TARGET);

    expect(world.calls).toEqual([
      `mergeBase ${DEFAULT_SHA} ${HEAD}`,
      `treeDiff ${MERGE_BASE} ${HEAD}`,
      `listSymlinks ${MERGE_BASE}`,
    ]);
  });

  test("reads the tip of another base branch from a fetch of that branch", async () => {
    const world = setUp();

    await readReviewChangeSummary(world.context, {
      ...TARGET,
      baseRefName: "release/1.x",
    });

    expect(world.calls).toEqual([
      "sync release/1.x",
      `mergeBase ${RELEASE_SHA} ${HEAD}`,
      `treeDiff ${MERGE_BASE} ${HEAD}`,
      `listSymlinks ${MERGE_BASE}`,
    ]);
  });

  test("flags the paths that protectedPaths of the default branch names", async () => {
    const world = setUp();

    const summary = await readReviewChangeSummary(world.context, {
      ...TARGET,
      protectedPaths: ["docs/**"],
    });

    expect(summary?.flags).toContainEqual({
      kind: "protected_paths",
      count: 1,
    });
  });

  test("flags the files of the CI", async () => {
    const world = setUp({
      diff: [entry(".github/workflows/ci.yml", { added: 4, deleted: 0 }, "A")],
    });

    const summary = await readReviewChangeSummary(world.context, TARGET);

    expect(summary?.flags).toEqual([{ kind: "ci_files", count: 1 }]);
  });

  test("flags every change when the merge base links the CI folder", async () => {
    const world = setUp({
      symlinks: [{ path: ".github/workflows" }],
      diff: [entry("src/a.ts", { added: 1, deleted: 0 })],
    });

    const summary = await readReviewChangeSummary(world.context, TARGET);

    expect(summary?.flags).toEqual([{ kind: "ci_files", count: 1 }]);
  });

  test("never flags the kinds that need the messages of the commits", async () => {
    const world = setUp();

    const summary = await readReviewChangeSummary(world.context, TARGET);

    expect(
      summary?.flags.filter(
        ({ kind }) => kind === "closing_reference" || kind === "unread_commits",
      ),
    ).toEqual([]);
  });

  test("records an empty diff as a summary of nothing", async () => {
    const world = setUp({ diff: [] });

    const summary = await readReviewChangeSummary(world.context, TARGET);

    expect(summary).toEqual({
      fileCount: 0,
      addedLines: 0,
      deletedLines: 0,
      binaryFileCount: 0,
      flags: [],
    });
  });
});

describe("the cases that leave the change summary out", () => {
  test("reads nothing when the name of the base branch is unknown", async () => {
    const world = setUp();

    const summary = await readReviewChangeSummary(world.context, {
      ...TARGET,
      baseRefName: null,
    });

    expect([summary, world.calls]).toEqual([undefined, []]);
  });

  test("reads nothing when the base branch is gone from origin", async () => {
    const world = setUp({ synced: { ok: true } });

    const summary = await readReviewChangeSummary(world.context, {
      ...TARGET,
      baseRefName: "release/1.x",
    });

    expect([summary, world.calls]).toEqual([undefined, ["sync release/1.x"]]);
  });

  test("reads nothing when the fetch of the base branch fails", async () => {
    const world = setUp({ synced: { ok: false, detail: "offline" } });

    const summary = await readReviewChangeSummary(world.context, {
      ...TARGET,
      baseRefName: "release/1.x",
    });

    expect(summary).toBeUndefined();
  });

  test("logs the fetch that failed", async () => {
    const world = setUp({ synced: { ok: false, detail: "offline" } });

    await readReviewChangeSummary(world.context, {
      ...TARGET,
      baseRefName: "release/1.x",
    });

    expect(world.logged).toEqual([
      [
        "Failed to read the change summary of review run run-1:",
        new Error("offline"),
      ],
    ]);
  });

  test("reads no diff when there is no merge base", async () => {
    const world = setUp({ mergeBase: undefined });

    const summary = await readReviewChangeSummary(world.context, TARGET);

    expect([summary, world.calls]).toEqual([
      undefined,
      [`mergeBase ${DEFAULT_SHA} ${HEAD}`],
    ]);
  });

  test("returns nothing and logs when the diff cannot be read", async () => {
    const world = setUp({ treeDiffFails: true });

    const summary = await readReviewChangeSummary(world.context, TARGET);

    expect([summary, world.logged]).toEqual([
      undefined,
      [
        [
          "Failed to read the change summary of review run run-1:",
          new Error("git failed"),
        ],
      ],
    ]);
  });
});
