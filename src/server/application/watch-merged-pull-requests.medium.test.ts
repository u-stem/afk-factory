import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { WatchedMerge } from "@/server/application/ports/post-merge-watch-store";
import { createWatchMergedPullRequests } from "@/server/application/watch-merged-pull-requests";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";

// テストの上限。git はすぐ終わるが、負荷の高い CI でも間に合う長さにする。
const TIMEOUT_MS = 10_000;

const NOW = new Date("2026-12-12T00:00:00.000Z");

let folder: string;
let home: string;
let origin: string;
let seed: string;
let repos: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "watch-merged-"));
  home = join(folder, "home");
  origin = join(folder, "origin.git");
  seed = join(folder, "seed");
  repos = join(folder, "repos");
  mkdirSync(home);
  mkdirSync(seed);
  gitOk([
    "init",
    "--quiet",
    "--bare",
    "--object-format=sha1",
    "--initial-branch=trunk",
    origin,
  ]);
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// テストの側で動かす git の環境。利用者の git の設定を読まず、書かない。
function testGitEnv(): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
}

function gitOk(args: readonly string[], cwd = folder): string {
  const result = Bun.spawnSync(["git", ...args], { cwd, env: testGitEnv() });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString();
}

// origin の trunk に、1つのコミットを足し、その SHA を返す。bare の origin に作業のフォルダを指定して直接コミットする。
let counter = 0;
function commitToOrigin(message: string): string {
  counter += 1;
  writeFileSync(join(seed, "file.txt"), `${counter}\n`);
  const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
  gitOk([...at, "add", "--all"]);
  gitOk([...at, "commit", "--quiet", "--message", message]);
  return gitOk([...at, "rev-parse", "HEAD"]).trim();
}

// 偽の保存先で、実物の git の複製に対して、1回分を流す。見つけた revert の時刻の記録を返す。
async function run(merge: Pick<WatchedMerge, "mergeCommitSha">) {
  const reverted: [string, Date][] = [];
  const logs: string[] = [];
  const watch = createWatchMergedPullRequests({
    store: {
      listWatched: () => [
        {
          runId: "run-1",
          repository: "acme/blog",
          prNumber: 7,
          defaultBranch: "trunk",
          mergedAt: NOW,
          postMergeCi: "passed",
          revertedAt: null,
          ...merge,
        },
      ],
      recordCi: () => true,
      recordRevert: (runId, at) => {
        reverted.push([runId, at]);
        return true;
      },
    },
    products: {
      listRegisteredRepositories: () => [
        {
          id: "repo-1",
          productId: "product-1",
          fullName: "acme/blog",
          githubId: null,
        },
      ],
    },
    github: {
      readMergeCheckStates: async () => ({ ok: true, value: new Map() }),
    },
    git: createGitWorkspace({
      reposDir: repos,
      env: { PATH: process.env.PATH ?? "", HOME: home },
      timeoutMs: TIMEOUT_MS,
      cloneUrl: () => pathToFileURL(origin).href,
    }),
    gitTurn: (task) => task(),
    clock: { now: () => NOW },
    isStopped: () => false,
    log: (message) => {
      logs.push(message);
    },
    onError: (error) => {
      throw error;
    },
  });
  await watch();
  return { reverted, logs };
}

describe("looking for a revert in a real clone", () => {
  test("finds a commit after the merge that reverts it", async () => {
    commitToOrigin("first");
    const merged = commitToOrigin("feat: add the cart");
    commitToOrigin("fix: something else");
    commitToOrigin(
      `Revert "feat: add the cart"\n\nThis reverts commit ${merged}.`,
    );

    const { reverted } = await run({ mergeCommitSha: merged });

    expect(reverted).toEqual([["run-1", NOW]]);
  });

  test("finds nothing when no later commit reverts the merge", async () => {
    const merged = commitToOrigin("feat: add the cart");
    commitToOrigin("fix: something else");

    const { reverted } = await run({ mergeCommitSha: merged });

    expect(reverted).toEqual([]);
  });

  test("does not take a revert that came before the merge", async () => {
    commitToOrigin("first");
    const merged = commitToOrigin("feat: add the cart");
    const earlier = commitToOrigin("fix: something else");
    commitToOrigin(`Revert it\n\nThis reverts commit ${earlier}.`);

    const { reverted } = await run({ mergeCommitSha: merged });

    expect(reverted).toEqual([]);
  });

  test("finds nothing when the merge is no longer in the history of the branch", async () => {
    const base = commitToOrigin("first");
    const merged = commitToOrigin("feat: add the cart");
    commitToOrigin(`Revert it\n\nThis reverts commit ${merged}.`);
    // 強制 push で、マージのコミットを向き先のブランチの履歴から外す。コミットは別のブランチに残る。
    gitOk(["--git-dir", origin, "update-ref", "refs/heads/kept", merged]);
    gitOk(["--git-dir", origin, "update-ref", "refs/heads/trunk", base]);

    const { reverted } = await run({ mergeCommitSha: merged });

    expect(reverted).toEqual([]);
  });

  test("is not a failure when the merge is no longer in the history of the branch", async () => {
    const base = commitToOrigin("first");
    const merged = commitToOrigin("feat: add the cart");
    gitOk(["--git-dir", origin, "update-ref", "refs/heads/kept", merged]);
    gitOk(["--git-dir", origin, "update-ref", "refs/heads/trunk", base]);

    const { logs } = await run({ mergeCommitSha: merged });

    expect(logs).toEqual([]);
  });

  test("logs nothing when it finds a revert", async () => {
    const merged = commitToOrigin("feat: add the cart");
    commitToOrigin(`Revert it\n\nThis reverts commit ${merged}.`);

    const { logs } = await run({ mergeCommitSha: merged });

    expect(logs).toEqual([]);
  });
});
