import { describe, expect, test } from "bun:test";

import type {
  GitWorkspace,
  TreeDiffEntry,
} from "@/server/application/ports/git-workspace";
import { createRunControl } from "@/server/application/run-control";
import {
  fakeContext,
  NO_GIT,
} from "@/server/application/run-work-item-context.test-support";
import {
  readReviewChangeSummary,
  writeReviewChangeSummary,
} from "@/server/application/run-work-item-review-summary";

const NOW = new Date("2026-12-13T09:00:00.000Z");
const DEFAULT_SHA = "d".repeat(40);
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
  symlinks?: readonly { path: string }[];
  treeDiffFails?: boolean;
  /** 範囲から、差分の文を作る関数。省くと、空の文を返す。 */
  textDiff?: (from: string, to: string) => string;
  /** blob の ID から中身への表。ないものを読むと、git が失敗する。 */
  blobs?: Readonly<Record<string, string>>;
  /** 差分を読んでいる間に、実行を止めるか。 */
  stopsWhileReading?: boolean;
  /** 実行への書き込みが失敗するか。 */
  updateFails?: boolean;
};

function setUp(options: Options = {}) {
  const calls: string[] = [];
  const logged: unknown[] = [];
  const written: unknown[] = [];
  const control = createRunControl();
  const stop = control.begin("run-1");
  const git: GitWorkspace = {
    ...NO_GIT,
    mergeBase: async (_repository, first, second) => {
      calls.push(`mergeBase ${first} ${second}`);
      return "mergeBase" in options ? options.mergeBase : MERGE_BASE;
    },
    treeDiff: async (_repository, from, to) => {
      calls.push(`treeDiff ${from} ${to}`);
      if (options.stopsWhileReading === true) control.stop("run-1");
      if (
        options.treeDiffFails === true ||
        options.stopsWhileReading === true
      ) {
        throw new Error("git failed");
      }
      return options.diff ?? DIFF;
    },
    textDiff: async (_repository, from, to) =>
      options.textDiff?.(from, to) ?? "",
    readBlob: async (_repository, oid) => {
      const text = options.blobs?.[oid];
      if (text === undefined) throw new Error("git failed");
      return { kind: "text", text };
    },
    listSymlinks: async (_repository, sha) => {
      calls.push(`listSymlinks ${sha}`);
      return options.symlinks ?? [];
    },
  };
  const context = fakeContext(NOW, {
    stop,
    deps: {
      git,
      runs: {
        findById: () => undefined,
        update: (_id, changes) => {
          if (options.updateFails === true)
            throw new Error("database is locked");
          written.push(changes);
          return true;
        },
        lastPushedSha: () => null,
        listConflictResolutions: () => [],
        listPullRequestCreations: () => [],
        listRevisionPushes: () => [],
        prBodies: () => [],
        prBodyHead: () => null,
        targetShas: () => [],
        listByWorkItem: () => [],
      },
      logError: (message, error) => {
        logged.push([message, error]);
      },
    },
  });
  return { context, calls, logged, written };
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
      productionLines: 14,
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

  test("reads only the local objects, from the tip the preparation synced", async () => {
    const world = setUp();

    await readReviewChangeSummary(world.context, TARGET);

    expect(world.calls).toEqual([
      `mergeBase ${DEFAULT_SHA} ${HEAD}`,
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

  test("flags a test file of the pull request that gained a skip marker", async () => {
    const oid = "c".repeat(40);
    const world = setUp({
      diff: [
        {
          ...entry("src/a.test.ts", { added: 1, deleted: 0 }, "A", {
            oldMode: "000000",
            newMode: "100644",
          }),
          newOid: oid,
        },
      ],
      blobs: { [oid]: 'it.only("a", () => {});\n' },
    });

    const summary = await readReviewChangeSummary(world.context, TARGET);

    expect(summary?.flags).toEqual([{ kind: "test_skipped", count: 1 }]);
  });

  test("flags a file that hides a character from the reader of the diff", async () => {
    const world = setUp({
      diff: [entry("src/a.ts", { added: 1, deleted: 0 })],
      // 範囲が違えば、足した行がない差分になる。
      textDiff: (from, to) =>
        from === MERGE_BASE && to === HEAD
          ? "+++ b/src/a.ts\n@@ -0,0 +1 @@\n+a\u200b\n"
          : "",
    });

    const summary = await readReviewChangeSummary(world.context, TARGET);

    expect(summary?.flags).toEqual([{ kind: "hidden_characters", count: 1 }]);
  });

  test("flags a code file that git takes as binary", async () => {
    const world = setUp({
      diff: [
        {
          ...entry("src/a.ts", { added: null, deleted: null }),
          newOid: "c".repeat(40),
        },
      ],
    });

    const summary = await readReviewChangeSummary(world.context, TARGET);

    expect(summary?.flags).toEqual([{ kind: "contents_unread", count: 1 }]);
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
      productionLines: 0,
      flags: [],
    });
  });
});

describe("the cases that leave the change summary out", () => {
  test.each<[string, string | null]>([
    ["the name of the base branch is unknown", null],
    ["the base branch is not the default branch", "release/1.x"],
  ])("reads nothing when %s", async (_case, baseRefName) => {
    const world = setUp();

    const summary = await readReviewChangeSummary(world.context, {
      ...TARGET,
      baseRefName,
    });

    expect([summary, world.calls, world.logged]).toEqual([undefined, [], []]);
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

  test("hands the range and its files before measuring the rest", async () => {
    const world = setUp({ blobs: {} });
    const handed: unknown[] = [];

    await readReviewChangeSummary(world.context, TARGET, (changes) => {
      handed.push(changes);
    });

    expect(handed).toEqual([
      {
        base: MERGE_BASE,
        files: [
          "src/cache.ts",
          "package.json",
          "docs/guide.md",
          "logo.png",
          "src/cache.test.ts",
        ],
      },
    ]);
  });

  test("hands no range when the diff cannot be read", async () => {
    const world = setUp({ treeDiffFails: true });
    const handed: unknown[] = [];

    await readReviewChangeSummary(world.context, TARGET, (changes) => {
      handed.push(changes);
    });

    expect(handed).toEqual([]);
  });

  test("does not log a failure that follows a stop of the run", async () => {
    const world = setUp({ stopsWhileReading: true });

    const summary = await readReviewChangeSummary(world.context, TARGET);

    expect([summary, world.logged]).toEqual([undefined, []]);
  });
});

describe("writing the change summary of a review", () => {
  const SUMMARY = {
    fileCount: 1,
    addedLines: 1,
    deletedLines: 0,
    binaryFileCount: 0,
    productionLines: null,
    flags: [],
  };

  test("writes it on the run", () => {
    const world = setUp();

    writeReviewChangeSummary(world.context, SUMMARY);

    expect(world.written).toEqual([{ changeSummary: SUMMARY }]);
  });

  test("logs a write that fails and goes on", () => {
    const world = setUp({ updateFails: true });

    writeReviewChangeSummary(world.context, SUMMARY);

    expect(world.logged).toEqual([
      [
        "Failed to write the change summary of review run run-1:",
        new Error("database is locked"),
      ],
    ]);
  });
});
