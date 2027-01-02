import { describe, expect, test } from "bun:test";

import {
  createHeldCiChanges,
  heldRunOf,
} from "@/server/application/held-ci-files";
import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import type { Run } from "@/server/application/ports/run-repository";

const AT = new Date("2026-12-06T09:00:00.000Z");
const START = "a".repeat(40);
const HEAD = "b".repeat(40);
const BASE = "e".repeat(40);
// 人が既定のブランチを取り込んだ後の、PR の基点。
const MERGED = "9".repeat(40);
const TARGET = "7".repeat(40);

const HELD: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/web",
  branch: "feature/afk-1",
  startedAt: AT,
  startSha: START,
  phase: "publishing",
  fixCount: 0,
  result: "paused",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: "ci_files_changed",
  pausedAt: AT,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: "main",
  heldSha: HEAD,
  heldAt: AT,
  pushAllowedSha: null,
  pushAllowedAt: null,
  pushAllowedEntry: null,
  closeReason: null,
  closeEntry: null,
  humanCommitCount: null,
  originRunId: null,
  continuesRunId: null,
  baseSha: null,
  pushedSha: null,
  report: null,
  reportUnreadable: false,
  reviewReport: null,
  reviewReportUnreadable: false,
  changeSummary: null,
  autoReviewReasons: null,
  targetSha: null,
  conflictHeadSha: null,
  placeKind: null,
};

// 記録した先頭を持たない保存先。
const NO_RUNS = { targetShas: () => [] };

// 止めた実行の、着手のコミットと範囲の起点と止めたコミットが決まった値。
const HELD_RUN = { ...HELD, startSha: START, base: START, heldSha: HEAD };

function entry(
  path: string,
  overrides: Partial<TreeDiffEntry> = {},
): TreeDiffEntry {
  return {
    status: "M",
    path,
    oldMode: "100644",
    newMode: "100644",
    oldOid: "1".repeat(40),
    newOid: "2".repeat(40),
    added: 1,
    deleted: 1,
    ...overrides,
  };
}

describe("heldRunOf", () => {
  test("finds the held run of the work item", () => {
    expect(heldRunOf({ findById: () => HELD_RUN }, "item-1", "run-1")).toEqual({
      ok: true,
      run: HELD_RUN,
    });
  });

  test("starts the range of a held revision run at the head of the pull request it began from", () => {
    const revision: Run = { ...HELD, originRunId: "run-0", baseSha: BASE };

    expect(
      heldRunOf({ findById: () => revision }, "item-1", "run-1"),
    ).toMatchObject({ ok: true, run: { startSha: START, base: BASE } });
  });

  test.each<[string, Run | undefined]>([
    ["no run", undefined],
    ["the run of another item", { ...HELD, workItemId: "item-2" }],
  ])("does not find the run (%s)", (_case, run) => {
    expect(heldRunOf({ findById: () => run }, "item-1", "run-1")).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each<[string, Partial<Run>]>([
    ["running", { result: "running", pauseReason: null }],
    ["paused by the user", { pauseReason: "user" }],
    ["no start commit", { startSha: null }],
    ["no held commit", { heldSha: null }],
  ])("refuses a run that is not held (%s)", (_case, overrides) => {
    expect(
      heldRunOf(
        { findById: () => ({ ...HELD, ...overrides }) },
        "item-1",
        "run-1",
      ),
    ).toEqual({ ok: false, reason: "conflict" });
  });
});

describe("createHeldCiChanges", () => {
  // 差分と、着手のコミットのリンクを返す偽の ports。読んだ順を `reads` に残す。
  // `failures` の回数だけ、差分の読み取りを失敗させる。
  function fakeGit(
    links: readonly { readonly path: string }[],
    options: {
      failures?: number;
      /** 範囲の起点のコミットだけに、別のリンクがあるとき。 */
      linksAtBase?: readonly { readonly path: string }[];
      /** 既定のブランチの先頭と PR の先頭の、共通の祖先。省くと、決まらない。 */
      mergeBase?: string;
    } = {},
  ) {
    const reads: string[] = [];
    let failures = options.failures ?? 0;
    const git = {
      treeDiff: async (_fullName: string, from: string, to: string) => {
        reads.push(`diff ${from} ${to}`);
        if (failures > 0) {
          failures -= 1;
          throw new Error("git failed");
        }
        return [entry(".github/workflows/ci.yml"), entry("src/index.ts")];
      },
      listSymlinks: async (_fullName: string, sha: string) => {
        reads.push(`links ${sha}`);
        return sha === BASE ? (options.linksAtBase ?? links) : links;
      },
      mergeBase: async () => options.mergeBase,
      isAncestor: async () => true,
    };
    return { git, reads };
  }

  const OTHER_HEAD = "c".repeat(40);

  test.each<[string, readonly { readonly path: string }[], string[]]>([
    ["no CI link", [], [".github/workflows/ci.yml"]],
    [
      "a CI link at the start commit",
      [{ path: ".github/workflows/deploy.yml" }],
      [".github/workflows/ci.yml", "src/index.ts"],
    ],
  ])(
    "keeps only the CI files of the diff (%s)",
    async (_case, links, paths) => {
      const { git } = fakeGit(links);
      const heldCiChanges = createHeldCiChanges(git, NO_RUNS);

      const changes = await heldCiChanges(HELD_RUN, HEAD);

      expect(changes.map((change) => change.path)).toEqual(paths);
    },
  );

  test("reads the links of the start commit and the diff to the head", async () => {
    const { git, reads } = fakeGit([]);
    const heldCiChanges = createHeldCiChanges(git, NO_RUNS);

    await heldCiChanges(HELD_RUN, HEAD);

    expect(reads).toEqual([`links ${START}`, `diff ${START} ${HEAD}`]);
  });

  test("reads the links of the start commit and the range base, and the diff from the range base", async () => {
    const { git, reads } = fakeGit([]);
    const heldCiChanges = createHeldCiChanges(git, NO_RUNS);

    await heldCiChanges({ ...HELD_RUN, base: BASE }, HEAD);

    expect(reads).toEqual([
      `links ${START}`,
      `links ${BASE}`,
      `diff ${BASE} ${HEAD}`,
    ]);
  });

  // 止めた修正の実行。取り込んだ後の PR の基点を決める、既定のブランチの先頭を持つ。
  const REVISION = {
    ...HELD_RUN,
    originRunId: "run-0",
    baseSha: BASE,
    base: BASE,
    targetSha: TARGET,
  };

  test("reads the links of the pull request base, not of the start commit, for a revision run after a merge at a recorded tip", async () => {
    const { git, reads } = fakeGit([], { mergeBase: MERGED });
    const heldCiChanges = createHeldCiChanges(git, {
      targetShas: () => [MERGED],
    });

    await heldCiChanges(REVISION, HEAD);

    expect(reads).toEqual([
      `links ${MERGED}`,
      `links ${BASE}`,
      `diff ${BASE} ${HEAD}`,
    ]);
  });

  test("reads the links of the tip of the run itself after a merge at that tip", async () => {
    const { git, reads } = fakeGit([], { mergeBase: TARGET });
    const heldCiChanges = createHeldCiChanges(git, NO_RUNS);

    await heldCiChanges(REVISION, HEAD);

    expect(reads).toEqual([
      `links ${TARGET}`,
      `links ${BASE}`,
      `diff ${BASE} ${HEAD}`,
    ]);
  });

  test("reads the links of the start commit after a merge at a tip that no run recorded", async () => {
    const { git, reads } = fakeGit([], { mergeBase: MERGED });
    const heldCiChanges = createHeldCiChanges(git, NO_RUNS);

    await heldCiChanges(REVISION, HEAD);

    expect(reads).toEqual([
      `links ${START}`,
      `links ${BASE}`,
      `diff ${BASE} ${HEAD}`,
    ]);
  });

  test("asks for the tips that the revision runs of the pull request recorded", async () => {
    const { git } = fakeGit([]);
    const asked: string[] = [];
    const heldCiChanges = createHeldCiChanges(git, {
      targetShas: (originRunId) => {
        asked.push(originRunId);
        return [];
      },
    });

    await heldCiChanges(REVISION, HEAD);

    expect(asked).toEqual(["run-0"]);
  });

  test("does not ask for tips for a run that is not a revision run", async () => {
    const { git } = fakeGit([]);
    const asked: string[] = [];
    const heldCiChanges = createHeldCiChanges(git, {
      targetShas: (originRunId) => {
        asked.push(originRunId);
        return [];
      },
    });

    await heldCiChanges(HELD_RUN, HEAD);

    expect(asked).toEqual([]);
  });

  test("reads the clone again when a later revision run recorded another tip", async () => {
    const { git, reads } = fakeGit([], { mergeBase: MERGED });
    let tips: readonly string[] = [];
    const heldCiChanges = createHeldCiChanges(git, { targetShas: () => tips });
    await heldCiChanges(REVISION, HEAD);
    tips = [MERGED];

    await heldCiChanges(REVISION, HEAD);

    expect(reads).toHaveLength(6);
  });

  test("reads the clone once when the same tips come back in another order", async () => {
    const { git, reads } = fakeGit([], { mergeBase: MERGED });
    let tips: readonly string[] = [MERGED, OTHER_HEAD];
    const heldCiChanges = createHeldCiChanges(git, { targetShas: () => tips });
    await heldCiChanges(REVISION, HEAD);
    tips = [OTHER_HEAD, MERGED];

    await heldCiChanges(REVISION, HEAD);

    expect(reads).toHaveLength(3);
  });

  test("reads the links of the start commit for a revision run without a merge", async () => {
    const { git, reads } = fakeGit([]);
    const heldCiChanges = createHeldCiChanges(git, NO_RUNS);

    await heldCiChanges(REVISION, HEAD);

    expect(reads).toEqual([
      `links ${START}`,
      `links ${BASE}`,
      `diff ${BASE} ${HEAD}`,
    ]);
  });

  test("reads the clone again when the tip of the default branch differs", async () => {
    const { git, reads } = fakeGit([], { mergeBase: MERGED });
    const heldCiChanges = createHeldCiChanges(git, {
      targetShas: () => [MERGED],
    });
    await heldCiChanges(REVISION, HEAD);

    await heldCiChanges({ ...REVISION, targetSha: OTHER_HEAD }, HEAD);

    expect(reads).toHaveLength(6);
  });

  test("keeps every file when the pull request added a CI link before the range base", async () => {
    const { git } = fakeGit([], {
      linksAtBase: [{ path: "x/action.yml" }],
    });
    const heldCiChanges = createHeldCiChanges(git, NO_RUNS);

    const changes = await heldCiChanges({ ...HELD_RUN, base: BASE }, HEAD);

    expect(changes.map((change) => change.path)).toEqual([
      ".github/workflows/ci.yml",
      "src/index.ts",
    ]);
  });

  test("reads the clone once for the same commits, even at the same time", async () => {
    const { git, reads } = fakeGit([]);
    const heldCiChanges = createHeldCiChanges(git, NO_RUNS);

    await Promise.all([
      heldCiChanges(HELD_RUN, HEAD),
      heldCiChanges(HELD_RUN, HEAD),
    ]);
    await heldCiChanges(HELD_RUN, HEAD);

    expect(reads).toHaveLength(2);
  });

  // 2回目の読み取りの数。着手のコミットと起点が違えば、リンクを2回読むので、1つ増える。
  test.each<[string, typeof HELD_RUN, string, number]>([
    ["another head", HELD_RUN, OTHER_HEAD, 4],
    ["another start", { ...HELD_RUN, startSha: OTHER_HEAD }, HEAD, 5],
    ["another base", { ...HELD_RUN, base: OTHER_HEAD }, HEAD, 5],
    ["another repository", { ...HELD_RUN, repository: "acme/api" }, HEAD, 4],
  ])("reads the clone again (%s)", async (_case, run, head, total) => {
    const { git, reads } = fakeGit([]);
    const heldCiChanges = createHeldCiChanges(git, NO_RUNS);
    await heldCiChanges(HELD_RUN, HEAD);

    await heldCiChanges(run, head);

    expect(reads).toHaveLength(total);
  });

  test("reads the clone again after a failed read", async () => {
    const { git, reads } = fakeGit([], { failures: 1 });
    const heldCiChanges = createHeldCiChanges(git, NO_RUNS);
    await heldCiChanges(HELD_RUN, HEAD).catch(() => {});

    await heldCiChanges(HELD_RUN, HEAD);

    expect(reads).toHaveLength(4);
  });

  // 着手のコミットと範囲の起点だけが違う、止めた実行。
  function runFrom(start: string) {
    return { ...HELD_RUN, startSha: start.repeat(40), base: start.repeat(40) };
  }

  test("forgets the least recently used commits past the bound", async () => {
    const { git, reads } = fakeGit([]);
    const heldCiChanges = createHeldCiChanges(git, NO_RUNS, 2);
    // d と e を覚え、d を使い直してから f を足す。いちばん長く使っていない e を忘れる。
    for (const start of ["d", "e", "d", "f"]) {
      await heldCiChanges(runFrom(start), HEAD);
    }
    reads.length = 0;

    for (const start of ["d", "f", "e"]) {
      await heldCiChanges(runFrom(start), HEAD);
    }

    expect(reads).toEqual([
      `links ${"e".repeat(40)}`,
      `diff ${"e".repeat(40)} ${HEAD}`,
    ]);
  });

  test("keeps a newer read when a forgotten read of the same commits fails", async () => {
    const reads: string[] = [];
    const failures: ((error: Error) => void)[] = [];
    const git = {
      treeDiff: async (_fullName: string, from: string) => {
        reads.push(from);
        // 最初の読み取りだけ、後から失敗させる。
        if (reads.length === 1) {
          return new Promise<never>((_resolve, reject) => {
            failures.push(reject);
          });
        }
        return [entry(".github/workflows/ci.yml")];
      },
      listSymlinks: async () => [],
      mergeBase: async () => undefined,
      isAncestor: async () => true,
    };
    const heldCiChanges = createHeldCiChanges(git, NO_RUNS, 1);
    const first = heldCiChanges(runFrom("d"), HEAD).catch(() => []);
    await heldCiChanges(runFrom("e"), HEAD);
    await heldCiChanges(runFrom("d"), HEAD);
    for (const fail of failures) fail(new Error("git failed"));
    await first;

    await heldCiChanges(runFrom("d"), HEAD);

    expect(reads).toHaveLength(3);
  });
});
