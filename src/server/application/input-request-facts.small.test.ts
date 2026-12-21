import { describe, expect, test } from "bun:test";

import { gatherFacts } from "@/server/application/input-request-facts";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import type { Run } from "@/server/application/ports/run-repository";
import { INPUT_REQUEST_LIMITS } from "@/server/domain/input-request";

const NOW = new Date("2026-12-10T09:00:00.000Z");
const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const WORKTREE = "/data/runs/run-1/worktree";

const RUN: Run = {
  extensionRepository: null,
  extensionSha: null,
  id: "run-1",
  workItemId: "item-1",
  attempt: 1,
  repository: "acme/blog",
  branch: "feature/afk-12",
  startedAt: NOW,
  startSha: BASE,
  phase: "verifying",
  fixCount: 2,
  result: "running",
  failureKind: null,
  failureDetail: null,
  failedCheck: "lint",
  finishedAt: null,
  activeMs: 12 * 60_000,
  costUsd: 0.756,
  sessionId: null,
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: null,
  pausedAt: null,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: "main",
  heldSha: null,
  heldAt: null,
  pushAllowedSha: null,
  pushAllowedAt: null,
  closeReason: null,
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
  risk: null,
  autoReviewReasons: null,
  targetSha: null,
  conflictHeadSha: null,
};

type Entry = Awaited<ReturnType<GitWorkspace["treeDiff"]>>[number];

function entry(
  path: string,
  overrides: Partial<Entry> = {},
): Awaited<ReturnType<GitWorkspace["treeDiff"]>>[number] {
  return {
    status: "M",
    path,
    oldMode: "100644",
    newMode: "100644",
    oldOid: "1".repeat(40),
    newOid: "2".repeat(40),
    added: 1,
    deleted: 0,
    ...overrides,
  };
}

type Options = {
  readonly head?: string | undefined;
  /** ブランチの先頭を読むと git が投げる。 */
  readonly headThrows?: boolean;
  readonly diff?: readonly Entry[] | "throws";
  readonly uncommitted?: readonly string[] | undefined | "throws";
  readonly config?: RepoConfigRead | "throws";
  readonly symlinks?: readonly { path: string }[] | "throws";
  /** 範囲のコミットのメッセージ。 */
  readonly messages?: readonly string[] | "throws";
  /** 作業項目の元の Issue の番号。同じリポジトリに登録した行がある。 */
  readonly issueNumber?: number;
  /** blob の ID から中身への表。`readBlob` が読む。 */
  readonly blobs?: Readonly<Record<string, string>>;
};

function setUp(options: Options = {}) {
  const calls: string[] = [];
  const present = (protectedPaths: readonly string[]): RepoConfigRead => ({
    kind: "present",
    config: {
      setup: [],
      checks: [],
      prTemplate: null,
      protectedPaths,
      workflowChanges: "hold",
    },
  });
  const git: Pick<
    GitWorkspace,
    | "branchHead"
    | "treeDiff"
    | "changedPaths"
    | "readFile"
    | "listSymlinks"
    | "commitsBetween"
    | "readBlob"
  > = {
    branchHead: async (path, branch) => {
      calls.push(`branchHead ${path} ${branch}`);
      if (options.headThrows === true) throw new Error("branchHead failed");
      return "head" in options ? options.head : HEAD;
    },
    treeDiff: async (fullName, from, to) => {
      calls.push(`treeDiff ${fullName} ${from} ${to}`);
      if (options.diff === "throws") throw new Error("treeDiff failed");
      return options.diff ?? [entry("src/a.ts")];
    },
    changedPaths: async (path) => {
      calls.push(`changedPaths ${path}`);
      if (options.uncommitted === "throws") {
        throw new Error("changedPaths failed");
      }
      return "uncommitted" in options ? options.uncommitted : [];
    },
    readFile: async (fullName, sha, path) => {
      calls.push(`readFile ${fullName} ${sha} ${path}`);
      if (options.config === "throws") throw new Error("readFile failed");
      return "config";
    },
    listSymlinks: async (fullName, sha) => {
      calls.push(`listSymlinks ${fullName} ${sha}`);
      if (options.symlinks === "throws") throw new Error("symlinks failed");
      return options.symlinks ?? [];
    },
    readBlob: async (_fullName, oid) => {
      const found = options.blobs?.[oid];
      if (found === undefined) throw new Error("readBlob failed");
      return { kind: "text", text: found };
    },
    commitsBetween: async (fullName, from, to) => {
      calls.push(`commitsBetween ${fullName} ${from} ${to}`);
      if (options.messages === "throws") throw new Error("log failed");
      return (options.messages ?? []).map((message, index) => ({
        sha: String(index).repeat(40),
        message,
      }));
    },
  };
  const gather = (
    run: Run = RUN,
    kind: Parameters<typeof gatherFacts>[3] = "checks_failed",
    fixNotStarted = false,
  ) =>
    gatherFacts(
      {
        git,
        logError: () => {},
        splits: { findParentOf: () => undefined },
        issues: {
          findByWorkItem: () =>
            options.issueNumber === undefined
              ? undefined
              : {
                  id: "I_1",
                  repository: "acme/blog",
                  repositoryId: "R_1",
                  number: options.issueNumber,
                  url: "https://github.com/acme/blog/issues/1",
                },
        },
        products: {
          findRepository: () => ({
            id: "repo-1",
            productId: "product-1",
            fullName: "acme/blog",
            githubId: "R_1",
            lastCheck: null,
          }),
        },
        parseRepoConfig: (text) =>
          text === "config"
            ? options.config === undefined || options.config === "throws"
              ? present([])
              : options.config
            : { kind: "missing" },
      },
      run,
      { worktree: WORKTREE, base: BASE },
      kind,
      "product-1",
      { budgetUsd: BUDGET_USD, fixNotStarted },
    );
  return { gather, calls };
}

const BUDGET_USD = 10;

describe("gatherFacts", () => {
  test("gives the numbers of the run that the factory counted", async () => {
    const { gather } = setUp();

    expect(await gather()).toMatchObject({
      failedCheck: "lint",
      fixCount: 2,
      fixLimit: 2,
      activeMs: 12 * 60_000,
      costUsd: 0.756,
    });
  });

  test("gives the budget limit that the caller read", async () => {
    const { gather } = setUp();

    expect((await gather()).budgetUsd).toBe(BUDGET_USD);
  });

  test("gives whether no fix was started for want of budget", async () => {
    const { gather } = setUp();

    expect((await gather(RUN, "checks_failed", true)).fixNotStarted).toBe(true);
  });

  test("says the budget is low when what is left cannot pay for a fix", async () => {
    const { gather } = setUp();

    expect(
      (await gather({ ...RUN, costUsd: BUDGET_USD - 1.4 })).budgetLow,
    ).toBe(true);
  });

  test("says the budget is not low when what is left can pay for a fix", async () => {
    const { gather } = setUp();

    expect(
      (await gather({ ...RUN, costUsd: BUDGET_USD - 1.5 })).budgetLow,
    ).toBe(false);
  });

  test("gives the head of the branch", async () => {
    const { gather } = setUp();

    expect((await gather()).headSha).toBe(HEAD);
  });

  test("gives the name of the failed check only for a failed check", async () => {
    const { gather } = setUp();

    expect((await gather(RUN, "no_commits")).failedCheck).toBeNull();
  });

  test("reads the difference from the commit that the run started from to the head", async () => {
    const { gather, calls } = setUp();

    await gather();

    expect(calls).toContain(`treeDiff acme/blog ${BASE} ${HEAD}`);
  });

  test("counts the files and the lines of the commits", async () => {
    const { gather } = setUp({
      diff: [
        entry("src/a.ts", { added: 100, deleted: 4 }),
        entry("src/b.ts", { added: 20, deleted: 10 }),
        entry("logo.png", { added: null, deleted: null }),
      ],
    });

    expect((await gather()).changes).toEqual({
      files: 3,
      additions: 120,
      deletions: 14,
      paths: ["src/a.ts", "src/b.ts", "logo.png"],
      omitted: 0,
    });
  });

  test("keeps the paths up to the limit and counts the rest", async () => {
    const diff = Array.from(
      { length: INPUT_REQUEST_LIMITS.paths + 3 },
      (_, index) => entry(`src/file-${index}.ts`),
    );
    const { gather } = setUp({ diff });

    const changes = (await gather()).changes;

    expect([changes?.paths.length, changes?.omitted, changes?.files]).toEqual([
      INPUT_REQUEST_LIMITS.paths,
      3,
      INPUT_REQUEST_LIMITS.paths + 3,
    ]);
  });

  test("cuts a long path to the limit of one path", async () => {
    const { gather } = setUp({
      diff: [entry(`src/${"x".repeat(INPUT_REQUEST_LIMITS.path + 50)}.ts`)],
    });

    const path = (await gather()).changes?.paths[0] ?? "";

    expect(Array.from(path).length).toBe(INPUT_REQUEST_LIMITS.path + 1);
  });

  test("writes a path with a line break as one line", async () => {
    const { gather } = setUp({ diff: [entry("src/a\nb.ts")] });

    expect((await gather()).changes?.paths).toEqual(["src/a?b.ts"]);
  });

  test("gives no changes and no flags when the head is gone", async () => {
    const { gather } = setUp({ head: undefined });

    expect(await gather()).toMatchObject({
      headSha: null,
      changes: null,
      reviewFlags: null,
    });
  });

  test("reads the other fields when the head cannot be read", async () => {
    const { gather } = setUp({ headThrows: true });

    expect(await gather()).toMatchObject({
      headSha: null,
      changes: null,
      uncommitted: { paths: [], omitted: 0 },
    });
  });

  test("gives no changes and no flags when the difference cannot be read", async () => {
    const { gather } = setUp({ diff: "throws" });

    expect(await gather()).toMatchObject({
      headSha: HEAD,
      changes: null,
      reviewFlags: null,
    });
  });

  test("gives the uncommitted paths apart from the changes", async () => {
    const { gather } = setUp({ uncommitted: ["docs/x.md", "docs/y.md"] });

    expect((await gather()).uncommitted).toEqual({
      paths: ["docs/x.md", "docs/y.md"],
      omitted: 0,
    });
  });

  test("keeps the uncommitted paths up to the limit and counts the rest", async () => {
    const { gather } = setUp({
      uncommitted: Array.from(
        { length: INPUT_REQUEST_LIMITS.paths + 2 },
        (_, index) => `docs/${index}.md`,
      ),
    });

    const uncommitted = (await gather()).uncommitted;

    expect([uncommitted?.paths.length, uncommitted?.omitted]).toEqual([
      INPUT_REQUEST_LIMITS.paths,
      2,
    ]);
  });

  test("gives no uncommitted paths when git cannot tell them", async () => {
    const { gather } = setUp({ uncommitted: undefined });

    expect((await gather()).uncommitted).toBeNull();
  });

  test("gives no uncommitted paths when git throws", async () => {
    const { gather } = setUp({ uncommitted: "throws" });

    expect((await gather()).uncommitted).toBeNull();
  });

  test("flags the changes that need the eyes of a person", async () => {
    const { gather } = setUp({ diff: [entry("package.json")] });

    expect((await gather()).reviewFlags).toEqual([
      {
        reason: "依存の宣言かロックファイルを変えた",
        paths: ["package.json"],
        omitted: 0,
      },
    ]);
  });

  test("flags a test file that lost a line", async () => {
    const { gather } = setUp({
      diff: [entry("src/a.test.ts", { deleted: 1 })],
      blobs: { ["2".repeat(40)]: 'test("a", () => {});\n' },
    });

    expect((await gather()).reviewFlags).toEqual([
      {
        reason: "既存のテストのファイルの行を書き換えたか消した",
        paths: ["src/a.test.ts"],
        omitted: 0,
      },
    ]);
  });

  test("does not flag a test file that only gained lines", async () => {
    const { gather } = setUp({
      diff: [entry("src/a.test.ts", { deleted: 0 })],
      blobs: { ["2".repeat(40)]: 'test("a", () => {});\n' },
    });

    expect((await gather()).reviewFlags).toEqual([]);
  });

  test("flags a test file that gained a skip marker", async () => {
    const { gather } = setUp({
      diff: [entry("src/a.test.ts", { status: "A", oldOid: null })],
      blobs: { ["2".repeat(40)]: 'test.skip("a", () => {});\n' },
    });

    expect((await gather()).reviewFlags?.map((flag) => flag.reason)).toEqual([
      "テストを飛ばす書き方（`.skip`、`.only`、`.todo`、`xit` など）を足した",
    ]);
  });

  test("flags a test file that could not be read", async () => {
    const { gather } = setUp({
      diff: [entry("src/a.test.ts", { status: "A", oldOid: null })],
    });

    expect((await gather()).reviewFlags).toEqual([
      {
        reason: "テストのファイルを読めず、飛ばす書き方を確かめていない",
        paths: ["src/a.test.ts"],
        omitted: 0,
      },
    ]);
  });

  test("flags the protected paths of the config at the commit that the run started from", async () => {
    const { gather, calls } = setUp({
      diff: [entry("db/schema.sql")],
      config: {
        kind: "present",
        config: {
          setup: [],
          checks: [],
          prTemplate: null,
          protectedPaths: ["db/**"],
          workflowChanges: "hold",
        },
      },
    });

    const flags = (await gather()).reviewFlags;

    expect([
      flags?.some((flag) => flag.paths.includes("db/schema.sql")),
      calls.includes(`readFile acme/blog ${BASE} .afk-factory/config.json`),
    ]).toEqual([true, true]);
  });

  test("flags the files of CI", async () => {
    const { gather } = setUp({ diff: [entry(".github/workflows/ci.yml")] });

    expect((await gather()).reviewFlags?.[0]?.paths).toEqual([
      ".github/workflows/ci.yml",
    ]);
  });

  test("gives no flags when the config is missing at the commit", async () => {
    const { gather } = setUp({ config: { kind: "missing" } });

    expect((await gather()).reviewFlags).toBeNull();
  });

  test("gives no flags when the config is malformed", async () => {
    const { gather } = setUp({
      config: {
        kind: "invalid",
        issues: { items: [{ kind: "json" }], omitted: 0 },
      },
    });

    expect((await gather()).reviewFlags).toBeNull();
  });

  test("gives no flags when the config cannot be read", async () => {
    const { gather } = setUp({ config: "throws" });

    expect((await gather()).reviewFlags).toBeNull();
  });

  test("gives no flags when the symlinks cannot be read", async () => {
    const { gather } = setUp({ symlinks: "throws" });

    expect((await gather()).reviewFlags).toBeNull();
  });

  test("keeps the paths of a flag up to the limit", async () => {
    const diff = Array.from(
      { length: INPUT_REQUEST_LIMITS.paths + 5 },
      (_, index) => entry(`.github/workflows/w${index}.yml`),
    );
    const { gather } = setUp({ diff });

    expect((await gather()).reviewFlags?.[0]?.paths).toHaveLength(
      INPUT_REQUEST_LIMITS.paths,
    );
  });

  test("keeps the number of the paths of a flag that were left out in a field of its own", async () => {
    const diff = Array.from(
      { length: INPUT_REQUEST_LIMITS.paths + 5 },
      (_, index) => entry(`.github/workflows/w${index}.yml`),
    );
    const { gather } = setUp({ diff });

    expect((await gather()).reviewFlags?.[0]?.omitted).toBe(5);
  });

  test("keeps no line about the left out paths among the paths of a flag", async () => {
    const diff = Array.from(
      { length: INPUT_REQUEST_LIMITS.paths + 5 },
      (_, index) => entry(`.github/workflows/w${index}.yml`),
    );
    const { gather } = setUp({ diff });

    expect(
      (await gather()).reviewFlags?.[0]?.paths.some((path) =>
        path.startsWith("ほか"),
      ),
    ).toBe(false);
  });

  test("reads the messages of the commits from the commit that the run started from to the head", async () => {
    const { gather, calls } = setUp();

    await gather();

    expect(calls).toContain(`commitsBetween acme/blog ${BASE} ${HEAD}`);
  });

  test("flags the references that the messages close", async () => {
    const { gather } = setUp({
      messages: ["fix: a thing\n\nFixes #12", "Closes acme/api#3"],
    });

    expect((await gather()).reviewFlags).toEqual([
      {
        reason:
          "コミットのメッセージに閉じる語があり、マージすると Issue か PR が閉じる",
        paths: ["#12", "acme/api#3"],
        omitted: 0,
      },
    ]);
  });

  test("does not flag the Issue that the factory closes", async () => {
    const { gather } = setUp({
      messages: ["Fixes #12"],
      issueNumber: 12,
    });

    expect((await gather()).reviewFlags).toEqual([]);
  });

  test("gives no flags when the messages cannot be read", async () => {
    const { gather } = setUp({ messages: "throws" });

    expect((await gather()).reviewFlags).toBeNull();
  });
});
