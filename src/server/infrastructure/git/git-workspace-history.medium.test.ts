import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { forgeMergeAsSingleParent } from "@/server/infrastructure/git/commit-graph-forgery.test-support";
import {
  branchOnOrigin,
  cloneDir,
  commitIn,
  commitToOrigin,
  failing,
  folder,
  FULL_NAME,
  gitOk,
  origin,
  rejection,
  repos,
  synced,
  takenIn,
  unrelatedCommitOnOrigin,
  useScratch,
  workspace,
  worktreeAt,
  wrappedGitEnv,
} from "@/server/infrastructure/git/git-workspace.test-support";

useScratch();

// 複製の中に、親を指定してコミットを作り、その SHA を返す。木は `tree` のコミットのものを使う。
function commitTree(
  tree: string,
  parents: readonly string[],
  message: string,
): string {
  return gitOk([
    `--git-dir=${cloneDir()}`,
    "commit-tree",
    `${tree}^{tree}`,
    ...parents.flatMap((parent) => ["-p", parent]),
    "-m",
    message,
  ]).trim();
}

// エージェントが複製に書ける、親を偽る `info/grafts` を置く。1行は `<コミット> <偽の親>...`。
function plantGrafts(lines: readonly string[]): void {
  mkdirSync(join(cloneDir(), "info"), { recursive: true });
  writeFileSync(join(cloneDir(), "info", "grafts"), `${lines.join("\n")}\n`);
}

// エージェントが複製に書ける、履歴を浅く見せる `shallow` を置く。中は、親を切るコミットの SHA。
function plantShallow(shas: readonly string[]): void {
  writeFileSync(join(cloneDir(), "shallow"), `${shas.join("\n")}\n`);
}

describe("commitsBetween", () => {
  test("returns the new commits, oldest first, with their messages", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const first = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    const second = commitIn(
      path,
      { "b.txt": "b\n" },
      "feat: add b\n\nCo-Authored-By: afktory <375400908+afktory@users.noreply.github.com>",
    );
    await takenIn(path);

    expect(await workspace().commitsBetween(FULL_NAME, sha, second)).toEqual([
      { sha: first, message: "feat: add a" },
      {
        sha: second,
        message:
          "feat: add b\n\nCo-Authored-By: afktory <375400908+afktory@users.noreply.github.com>",
      },
    ]);
  });

  test("returns nothing when the head is the base", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await synced();

    expect(await workspace().commitsBetween(FULL_NAME, sha, sha)).toEqual([]);
  });

  test("does not list the commits after the given head", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const first = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    commitIn(path, { "b.txt": "b\n" }, "feat: add b");
    await takenIn(path);

    expect(
      (await workspace().commitsBetween(FULL_NAME, sha, first)).map(
        (commit) => commit.sha,
      ),
    ).toEqual([first]);
  });

  test("lists both parents of a merge unless asked for the first parent only", async () => {
    const base = commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const other = commitTree(base, [base], "feat: other");
    const work = commitTree(base, [base], "feat: work");
    const merge = commitTree(base, [work, other], "Merge branch 'main'");

    expect(
      (await workspace().commitsBetween(FULL_NAME, base, merge)).map(
        (commit) => commit.sha,
      ),
    ).toContain(other);
    expect(
      (
        await workspace().commitsBetween(FULL_NAME, base, merge, {
          firstParent: true,
        })
      ).map((commit) => commit.sha),
    ).toEqual([work, merge]);
  });

  test("leaves out the merge commit itself when asked for no merges", async () => {
    const base = commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const other = commitTree(base, [base], "feat: other");
    const work = commitTree(base, [base], "feat: work");
    const merge = commitTree(base, [work, other], "Merge branch 'main'");

    expect(
      (
        await workspace().commitsBetween(FULL_NAME, base, merge, {
          firstParent: true,
          noMerges: true,
        })
      ).map((commit) => commit.sha),
    ).toEqual([work]);
  });

  test("lists the real commits when a graft file of the clone cuts the history", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const first = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    const second = commitIn(path, { "b.txt": "b\n" }, "feat: add b");
    await takenIn(path);
    plantGrafts([second]);

    expect(
      (await workspace().commitsBetween(FULL_NAME, sha, second)).map(
        (commit) => commit.sha,
      ),
    ).toEqual([first, second]);
  });

  test("lists the real commits when the clone is made shallow", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const first = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    const second = commitIn(path, { "b.txt": "b\n" }, "feat: add b");
    await takenIn(path);
    plantShallow([second]);

    expect(
      (await workspace().commitsBetween(FULL_NAME, sha, second)).map(
        (commit) => commit.sha,
      ),
    ).toEqual([first, second]);
  });

  test.each(["--all", "feature/afk-1", "abc"])(
    "refuses a value that is not a commit sha (%s)",
    async (value) => {
      const sha = commitToOrigin({ "README.md": "hello\n" });
      await synced();

      expect(
        await rejection(workspace().commitsBetween(FULL_NAME, sha, value)),
      ).toMatchObject({ message: `invalid commit sha: ${value}` });
    },
  );

  test("throws when git fails on a commit that the clone does not have", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await synced();

    expect(
      await rejection(
        workspace().commitsBetween(FULL_NAME, sha, "1".repeat(40)),
      ),
    ).toMatchObject({ message: expect.stringContaining("git log failed") });
  });

  test("leaves no temporary view behind", async () => {
    // 一時フォルダの置き場(TMPDIR)を、空のフォルダに変えて戻す。
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const scratch = join(folder, "scratch");
    mkdirSync(scratch);
    const original = process.env.TMPDIR;
    process.env.TMPDIR = scratch;
    try {
      await workspace().commitsBetween(FULL_NAME, sha, sha);
    } finally {
      if (original === undefined) Reflect.deleteProperty(process.env, "TMPDIR");
      else process.env.TMPDIR = original;
    }

    expect(readdirSync(scratch)).toEqual([]);
  });
});

// 複製に、マージのコミットを含む履歴を作り、そのマージを、親が1つだと偽る commit-graph を置く。
// マージの後ろに、通常のコミットを足す。偽の親は、マージの後ろのコミットからたどるときに効く。
async function forgedMergeHistory() {
  const base = commitToOrigin({ "README.md": "hello\n" });
  await synced();
  const side = commitTree(base, [base], "side");
  const main = commitTree(base, [base], "main");
  const merge = commitTree(base, [main, side], "merge");
  const tip = commitTree(base, [merge], "tip");
  gitOk([`--git-dir=${cloneDir()}`, "update-ref", "refs/heads/forged", tip]);
  forgeMergeAsSingleParent(cloneDir(), merge, (...args) => gitOk(args));
  return { base, side, main, merge, tip };
}

describe("a forged commit-graph in the clone", () => {
  // 偽の commit-graph は、素の git には効く。この試験が、下の試験の前提である。
  test("hides the second parent of a merge from plain git", async () => {
    const { base, tip } = await forgedMergeHistory();

    expect(
      gitOk([
        `--git-dir=${cloneDir()}`,
        "rev-list",
        "--count",
        `${base}..${tip}`,
      ]).trim(),
    ).toBe("3");
  });

  test("does not hide the commits of the second parent from commitsBetween", async () => {
    const { base, side, tip } = await forgedMergeHistory();

    expect(
      (await workspace().commitsBetween(FULL_NAME, base, tip)).map(
        (commit) => commit.sha,
      ),
    ).toContain(side);
  });

  test("does not hide the second parent of a merge from isAncestor", async () => {
    const { side, tip } = await forgedMergeHistory();

    expect(await workspace().isAncestor(FULL_NAME, side, tip)).toBe(true);
  });

  test("does not change the merge base that mergeBase answers", async () => {
    const { side, tip } = await forgedMergeHistory();

    expect(await workspace().mergeBase(FULL_NAME, side, tip)).toBe(side);
  });
});

describe("mergeBase", () => {
  test("returns the commit that two branches forked from", async () => {
    const base = commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const left = commitTree(base, [base], "left");
    const right = commitTree(base, [base], "right");

    expect(await workspace().mergeBase(FULL_NAME, left, right)).toBe(base);
  });

  test("returns the older commit when one is the ancestor of the other", async () => {
    const base = commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const child = commitTree(base, [base], "child");

    expect(await workspace().mergeBase(FULL_NAME, base, child)).toBe(base);
  });

  test("returns nothing for commits of unrelated histories", async () => {
    const first = commitToOrigin({ "README.md": "hello\n" });
    const other = unrelatedCommitOnOrigin();
    branchOnOrigin("other", other);
    await synced();

    expect(
      await workspace().mergeBase(FULL_NAME, first, other),
    ).toBeUndefined();
  });

  test("returns nothing when the commits have two merge bases", async () => {
    const base = commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const x = commitTree(base, [base], "x");
    const y = commitTree(base, [base], "y");
    const left = commitTree(base, [x, y], "left");
    const right = commitTree(base, [y, x], "right");

    expect(await workspace().mergeBase(FULL_NAME, left, right)).toBeUndefined();
  });

  test("returns the real merge base when a graft file of the clone moves a commit", async () => {
    const base = commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const left = commitTree(base, [base], "left");
    const right = commitTree(base, [base], "right");
    // 右のコミットは、左のコミットの子だと偽られる。
    plantGrafts([`${right} ${left}`]);

    expect(await workspace().mergeBase(FULL_NAME, left, right)).toBe(base);
  });

  test("returns the real merge base when the clone is made shallow", async () => {
    const base = commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const left = commitTree(base, [base], "left");
    const right = commitTree(base, [base], "right");
    plantShallow([left, right]);

    expect(await workspace().mergeBase(FULL_NAME, left, right)).toBe(base);
  });

  test.each(["--all", "feature/afk-1", "abc"])(
    "refuses a value that is not a commit sha (%s)",
    async (value) => {
      const base = commitToOrigin({ "README.md": "hello\n" });
      await synced();

      expect(
        await rejection(workspace().mergeBase(FULL_NAME, value, base)),
      ).toMatchObject({ message: `invalid commit sha: ${value}` });
    },
  );

  test("throws when git fails on a commit that the clone does not have", async () => {
    const base = commitToOrigin({ "README.md": "hello\n" });
    await synced();

    expect(
      await rejection(workspace().mergeBase(FULL_NAME, "1".repeat(40), base)),
    ).toMatchObject({
      message: expect.stringContaining("git merge-base failed"),
    });
  });
});

describe("isAncestor", () => {
  test("is true for a commit and its descendant", async () => {
    const first = commitToOrigin({ "README.md": "hello\n" });
    const second = commitToOrigin({ "a.txt": "a\n" });
    await synced();

    expect(await workspace().isAncestor(FULL_NAME, first, second)).toBe(true);
  });

  test("is true for the same commit", async () => {
    const first = commitToOrigin({ "README.md": "hello\n" });
    await synced();

    expect(await workspace().isAncestor(FULL_NAME, first, first)).toBe(true);
  });

  test("is false for a descendant and its ancestor", async () => {
    const first = commitToOrigin({ "README.md": "hello\n" });
    const second = commitToOrigin({ "a.txt": "a\n" });
    await synced();

    expect(await workspace().isAncestor(FULL_NAME, second, first)).toBe(false);
  });

  test("is false for commits of unrelated histories", async () => {
    const first = commitToOrigin({ "README.md": "hello\n" });
    const other = unrelatedCommitOnOrigin();
    branchOnOrigin("other", other);
    await synced();

    expect(await workspace().isAncestor(FULL_NAME, first, other)).toBe(false);
  });

  test("is false for an unrelated commit that a graft file of the clone makes a child", async () => {
    const first = commitToOrigin({ "README.md": "hello\n" });
    const other = unrelatedCommitOnOrigin();
    branchOnOrigin("other", other);
    await synced();
    plantGrafts([`${other} ${first}`]);

    expect(await workspace().isAncestor(FULL_NAME, first, other)).toBe(false);
  });

  test("is true for a descendant that a shallow file of the clone cuts off", async () => {
    const first = commitToOrigin({ "README.md": "hello\n" });
    const second = commitToOrigin({ "a.txt": "a\n" });
    await synced();
    plantShallow([second]);

    expect(await workspace().isAncestor(FULL_NAME, first, second)).toBe(true);
  });

  test.each(["--all", "feature/afk-1", "abc"])(
    "refuses a value that is not a commit sha (%s)",
    async (value) => {
      const first = commitToOrigin({ "README.md": "hello\n" });
      await synced();

      expect(
        await rejection(workspace().isAncestor(FULL_NAME, value, first)),
      ).toMatchObject({
        message: `invalid commit sha: ${value}`,
      });
    },
  );

  test("throws when git fails on a commit that the clone does not have", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();

    expect(
      await rejection(
        workspace().isAncestor(FULL_NAME, "1".repeat(40), "2".repeat(40)),
      ),
    ).toMatchObject({
      message: expect.stringContaining("git merge-base failed"),
    });
  });
});

describe("pullRequestCommits", () => {
  const SIGNED =
    "feat: add a\n\nCo-Authored-By: afktory <375400908+afktory@users.noreply.github.com>";

  // origin の参照 `ref` に、`parents` を親に持つコミットを足し、その SHA を返す。木は最初の親のものを使う。
  function commitOnOriginRef(
    ref: string,
    parents: readonly string[],
    message: string,
  ): string {
    const at = `--git-dir=${origin}`;
    const tree = gitOk([at, "rev-parse", `${parents[0] ?? ""}^{tree}`]).trim();
    const sha = gitOk([
      at,
      "commit-tree",
      tree,
      ...parents.flatMap((parent) => ["-p", parent]),
      "-m",
      message,
    ]).trim();
    gitOk([at, "update-ref", ref, sha]);
    return sha;
  }

  test("returns the commits after the start, oldest first", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    const agent = commitOnOriginRef("refs/pull/7/head", [start], SIGNED);
    const human = commitOnOriginRef("refs/pull/7/head", [agent], "fix: tweak");
    await synced();

    expect(await workspace().pullRequestCommits(FULL_NAME, 7, start)).toEqual({
      ok: true,
      commits: [
        { sha: agent, parentCount: 1, message: SIGNED },
        { sha: human, parentCount: 1, message: "fix: tweak" },
      ],
    });
  });

  test("reads the pull request after its branch is gone", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    const agent = commitOnOriginRef(
      "refs/heads/feature/afk-1",
      [start],
      SIGNED,
    );
    await synced();
    gitOk([`--git-dir=${origin}`, "update-ref", "refs/pull/7/head", agent]);
    gitOk([`--git-dir=${origin}`, "branch", "-D", "feature/afk-1"]);

    const read = await workspace().pullRequestCommits(FULL_NAME, 7, start);

    expect(read.ok && read.commits.map((commit) => commit.sha)).toEqual([
      agent,
    ]);
  });

  test("follows only the first parent through a merge", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    const agent = commitOnOriginRef("refs/pull/7/head", [start], SIGNED);
    const trunk = commitToOrigin({ "README.md": "hello again\n" });
    const merge = commitOnOriginRef(
      "refs/pull/7/head",
      [agent, trunk],
      "Merge branch 'trunk' into feature/afk-1",
    );
    await synced();

    const read = await workspace().pullRequestCommits(FULL_NAME, 7, start);

    expect(
      read.ok && read.commits.map(({ sha, parentCount }) => [sha, parentCount]),
    ).toEqual([
      [agent, 1],
      [merge, 2],
    ]);
  });

  test("leaves the refs of the clone as they were", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    commitOnOriginRef("refs/pull/7/head", [start], SIGNED);
    await synced();
    const clone = join(repos, "acme", "blog.git");
    const before = gitOk([`--git-dir=${clone}`, "for-each-ref"]);

    await workspace().pullRequestCommits(FULL_NAME, 7, start);

    expect(gitOk([`--git-dir=${clone}`, "for-each-ref"])).toBe(before);
  });

  test("fails for a pull request that origin does not have", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    await synced();

    const read = await workspace().pullRequestCommits(FULL_NAME, 9, start);

    expect(read).toMatchObject({
      ok: false,
      detail: expect.stringContaining("git fetch failed"),
    });
  });

  test("fails when git cannot read the commits", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    commitOnOriginRef("refs/pull/7/head", [start], SIGNED);
    await synced();

    const read = await workspace().pullRequestCommits(
      FULL_NAME,
      7,
      "0".repeat(40),
    );

    expect(read).toMatchObject({
      ok: false,
      detail: expect.stringContaining("git log failed"),
    });
  });

  test("fails without a clone", async () => {
    commitToOrigin({ "README.md": "hello\n" });

    expect(
      await workspace().pullRequestCommits(FULL_NAME, 7, "0".repeat(40)),
    ).toEqual({ ok: false, detail: "the clone of acme/blog does not exist" });
  });

  test("fails for a name that is not owner/name", async () => {
    expect(
      await workspace().pullRequestCommits("blog", 7, "0".repeat(40)),
    ).toEqual({ ok: false, detail: "invalid repository name: blog" });
  });

  test.each([
    ["an option", "--output=x"],
    ["a branch name", "main"],
    ["an upper-case hex", "A".repeat(40)],
    ["a hex of the wrong length", "a".repeat(41)],
    ["an empty string", ""],
  ])("fails for %s as the start commit", async (_name, from) => {
    expect(await workspace().pullRequestCommits(FULL_NAME, 7, from)).toEqual({
      ok: false,
      detail: `invalid commit sha: ${from}`,
    });
  });

  test("fails when the temporary repository cannot be made", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    commitOnOriginRef("refs/pull/7/head", [start], SIGNED);
    await synced();

    const read = await workspace({
      env: wrappedGitEnv(failing("init")),
    }).pullRequestCommits(FULL_NAME, 7, start);

    expect(read).toEqual({
      ok: false,
      detail: "git init failed: fake failure",
    });
  });

  test("refuses a clone that borrows objects from another repository", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const clone = join(repos, "acme", "blog.git");
    writeFileSync(join(clone, "objects", "info", "alternates"), "/elsewhere\n");

    expect(await workspace().pullRequestCommits(FULL_NAME, 7, start)).toEqual({
      ok: false,
      detail:
        "the clone borrows objects from another repository (objects/info/alternates)",
    });
  });
});

describe("fetchPullRequestHead", () => {
  // origin の参照 `ref` に、`parent` を親に持つコミットを足し、その SHA を返す。
  function commitOnOriginRef(ref: string, parent: string): string {
    const at = `--git-dir=${origin}`;
    const tree = gitOk([at, "rev-parse", `${parent}^{tree}`]).trim();
    const sha = gitOk([
      at,
      "commit-tree",
      tree,
      "-p",
      parent,
      "-m",
      "feat: change",
    ]).trim();
    gitOk([at, "update-ref", ref, sha]);
    return sha;
  }

  test("returns the head of the pull request", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    const head = commitOnOriginRef("refs/pull/7/head", start);
    await synced();

    expect(await workspace().fetchPullRequestHead(FULL_NAME, 7)).toEqual({
      ok: true,
      sha: head,
    });
  });

  test("puts the objects of the head into the clone", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    const head = commitOnOriginRef("refs/pull/7/head", start);
    await synced();
    const clone = join(repos, "acme", "blog.git");

    await workspace().fetchPullRequestHead(FULL_NAME, 7);

    expect(gitOk([`--git-dir=${clone}`, "cat-file", "-t", head]).trim()).toBe(
      "commit",
    );
  });

  test("leaves the refs of the clone as they were", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    commitOnOriginRef("refs/pull/7/head", start);
    await synced();
    const clone = join(repos, "acme", "blog.git");
    const before = gitOk([`--git-dir=${clone}`, "for-each-ref"]);

    await workspace().fetchPullRequestHead(FULL_NAME, 7);

    expect(gitOk([`--git-dir=${clone}`, "for-each-ref"])).toBe(before);
  });

  test("fails for a pull request that origin does not have", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();

    const read = await workspace().fetchPullRequestHead(FULL_NAME, 9);

    expect(read).toMatchObject({
      ok: false,
      detail: expect.stringContaining("git fetch failed"),
    });
  });

  test("fails without a clone", async () => {
    commitToOrigin({ "README.md": "hello\n" });

    expect(await workspace().fetchPullRequestHead(FULL_NAME, 7)).toEqual({
      ok: false,
      detail: "the clone of acme/blog does not exist",
    });
  });

  test("fails for a name that is not owner/name", async () => {
    expect(await workspace().fetchPullRequestHead("blog", 7)).toEqual({
      ok: false,
      detail: "invalid repository name: blog",
    });
  });

  test("refuses a clone that borrows objects from another repository", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const clone = join(repos, "acme", "blog.git");
    writeFileSync(join(clone, "objects", "info", "alternates"), "/elsewhere\n");

    expect(await workspace().fetchPullRequestHead(FULL_NAME, 7)).toEqual({
      ok: false,
      detail:
        "the clone borrows objects from another repository (objects/info/alternates)",
    });
  });

  test("fails when git cannot read the fetched ref", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    commitOnOriginRef("refs/pull/7/head", start);
    await synced();

    const read = await workspace({
      env: wrappedGitEnv(failing("--verify")),
    }).fetchPullRequestHead(FULL_NAME, 7);

    expect(read).toEqual({
      ok: false,
      detail: "git rev-parse failed: fake failure",
    });
  });

  test("fails when the temporary repository cannot be made", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    commitOnOriginRef("refs/pull/7/head", start);
    await synced();

    const read = await workspace({
      env: wrappedGitEnv(failing("init")),
    }).fetchPullRequestHead(FULL_NAME, 7);

    expect(read).toEqual({
      ok: false,
      detail: "git init failed: fake failure",
    });
  });
});

describe("firstParent", () => {
  test("gives the first of the parents of a merge", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await worktreeAt(sha);
    const one = commitTree(sha, [sha], "one");
    const two = commitTree(sha, [sha], "two");

    expect(
      await workspace().firstParent(
        FULL_NAME,
        commitTree(sha, [one, two], "merge"),
      ),
    ).toBe(one);
  });

  test("gives nothing for a commit without a parent", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await worktreeAt(sha);

    expect(
      await workspace().firstParent(FULL_NAME, commitTree(sha, [], "root")),
    ).toBeNull();
  });

  test("refuses a value that is not a commit", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();

    expect(
      await rejection(workspace().firstParent(FULL_NAME, "--all")),
    ).toBeInstanceOf(Error);
  });
});
