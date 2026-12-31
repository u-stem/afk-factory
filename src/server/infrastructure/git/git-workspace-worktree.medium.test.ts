import { beforeEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  branchExists,
  branchOnOrigin,
  cloneDir,
  commitIn,
  commitToOrigin,
  envWithoutGit,
  folder,
  FULL_NAME,
  gitOk,
  home,
  oldWorktreeAt,
  origin,
  recordedCalls,
  rejection,
  repos,
  synced,
  useScratch,
  workspace,
  worktreeAt,
  wrappedGitEnv,
} from "@/server/infrastructure/git/git-workspace.test-support";

useScratch();

describe("createWorktree", () => {
  test("checks out the commit", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });

    const path = await worktreeAt(sha);

    expect(gitOk(["rev-parse", "HEAD"], path).trim()).toBe(sha);
  });

  test("puts the worktree on the new branch", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });

    const path = await worktreeAt(sha, "fix/afk-7-2");

    expect(gitOk(["branch", "--show-current"], path).trim()).toBe(
      "fix/afk-7-2",
    );
  });

  test("does not touch a worktree that is already there", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const head = commitIn(path, { "a.txt": "a\n" }, "feat: add a");

    const made = await workspace().createWorktree(
      FULL_NAME,
      path,
      "feature/afk-2",
      sha,
    );

    expect([made, gitOk(["rev-parse", "HEAD"], path).trim()]).toEqual([
      false,
      head,
    ]);
  });

  test("returns false when the commit is not in the clone", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();

    expect(
      await workspace().createWorktree(
        FULL_NAME,
        join(folder, "runs", "w", "worktree"),
        "feature/afk-1",
        "1".repeat(40),
      ),
    ).toBe(false);
  });

  // 共有の複製を囲いの中から書けなくするので、ブランチもコミットも、作業ごとの複製に置く。
  test("leaves the shared clone without the branch", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });

    await worktreeAt(sha);

    expect(branchExists("feature/afk-1")).toBe(false);
  });

  test("shows the branches of origin, and the default one at its tip", async () => {
    const old = commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const sha = commitToOrigin({ "README.md": "newer\n" });
    await workspace().sync(FULL_NAME);

    const path = await worktreeAt(old);

    expect(gitOk(["rev-parse", "origin/trunk", "trunk"], path)).toBe(
      `${sha}\n${sha}\n`,
    );
  });

  // 共有の複製の HEAD は、最初の複製のときの、既定のブランチの名前のままである。
  test("shows the branches of origin after the default one was renamed", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await synced();
    gitOk([`--git-dir=${origin}`, "branch", "--move", "trunk", "main"]);
    await workspace().sync(FULL_NAME);

    const path = await worktreeAt(sha);

    expect(
      gitOk(["for-each-ref", "--format=%(refname:short)"], path)
        .trim()
        .split("\n"),
    ).toEqual(["feature/afk-1", "origin/main"]);
  });

  // macOS のファイルシステムは、大文字と小文字を区別しない。最初の複製は、どちらも `packed-refs` に持つ。
  test("shows tags whose names differ only in case", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const packed = join(origin, "packed-refs");
    writeFileSync(packed, `${sha} refs/tags/V1\n${sha} refs/tags/v1\n`);

    const path = await worktreeAt(sha);

    expect(gitOk(["tag"], path)).toBe("V1\nv1\n");
  });

  test("tells the tools where the repository comes from", async () => {
    const path = await worktreeAt(commitToOrigin({ "README.md": "hello\n" }));

    expect(gitOk(["remote", "get-url", "origin"], path).trim()).toBe(
      pathToFileURL(origin).href,
    );
  });

  test("throws when git cannot start", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await synced();

    const created = workspace({ env: envWithoutGit() }).createWorktree(
      FULL_NAME,
      join(folder, "runs", "w"),
      "feature/afk-1",
      sha,
    );

    expect(await rejection(created)).toEqual(
      new Error("git rev-parse could not run or did not finish"),
    );
  });
});

describe("repository code", () => {
  // 複製に置かれたフックが動いたら、印のファイルを書く。
  function plantHook(where: "hooks" | "hooksPath", name: string): void {
    const clone = join(repos, "acme", "blog.git");
    const hooks =
      where === "hooks" ? join(clone, "hooks") : join(folder, "planted");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, name), `#!/bin/sh\ntouch "${folder}/ran"\n`, {
      mode: 0o755,
    });
    if (where === "hooksPath") {
      gitOk([`--git-dir=${clone}`, "config", "core.hooksPath", hooks]);
    }
  }

  test.each<["hooks" | "hooksPath"]>([["hooks"], ["hooksPath"]])(
    "does not run the post-checkout hook of the clone on createWorktree (%s)",
    async (where) => {
      const sha = commitToOrigin({ "README.md": "hello\n" });
      await synced();
      plantHook(where, "post-checkout");

      await workspace().createWorktree(
        FULL_NAME,
        join(folder, "runs", "w"),
        "feature/afk-1",
        sha,
      );

      expect(existsSync(join(folder, "ran"))).toBe(false);
    },
  );

  test("does not run the fsmonitor of the clone", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const monitor = join(folder, "monitor");
    writeFileSync(monitor, `#!/bin/sh\ntouch "${folder}/ran"\n`, {
      mode: 0o755,
    });
    gitOk(["config", "core.fsmonitor", monitor], path);

    await workspace().isClean(path);

    expect(existsSync(join(folder, "ran"))).toBe(false);
  });
});

describe("currentBranch", () => {
  test("returns the branch of the worktree", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha, "fix/afk-7-2");

    expect(await workspace().currentBranch(path)).toBe("fix/afk-7-2");
  });

  test.each([
    ["detached HEAD", ["checkout", "--quiet", "--detach"]],
    ["HEAD on a tag", ["symbolic-ref", "HEAD", "refs/tags/v1"]],
  ])("returns null when HEAD is not on a branch (%s)", async (_case, args) => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    gitOk(args, path);

    expect(await workspace().currentBranch(path)).toBeNull();
  });

  test("throws when git fails", async () => {
    const plain = join(folder, "plain");
    mkdirSync(plain);

    expect(await rejection(workspace().currentBranch(plain))).toMatchObject({
      message: expect.stringContaining("git symbolic-ref failed"),
    });
  });
});

describe("branchHead", () => {
  test("returns the commit at the tip of the branch", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const head = commitIn(path, { "a.txt": "a\n" }, "feat: add a");

    expect(await workspace().branchHead(FULL_NAME, path, "feature/afk-1")).toBe(
      head,
    );
  });

  test("reads the branch, not HEAD", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const tip = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    gitOk(["checkout", "--quiet", "--detach"], path);
    commitIn(path, { "b.txt": "b\n" }, "feat: add b");

    expect(await workspace().branchHead(FULL_NAME, path, "feature/afk-1")).toBe(
      tip,
    );
  });

  test("returns undefined for a branch that does not exist", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);

    expect(
      await workspace().branchHead(FULL_NAME, path, "feature/other"),
    ).toBeUndefined();
  });

  test("makes the commit readable in the shared clone", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const head = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    const before = await workspace().readFile(FULL_NAME, head, "a.txt");

    await workspace().branchHead(FULL_NAME, path, "feature/afk-1");

    expect([
      before,
      await workspace().readFile(FULL_NAME, head, "a.txt"),
    ]).toEqual([undefined, "a\n"]);
  });

  test("throws when git fails", async () => {
    const plain = join(folder, "plain");
    mkdirSync(plain);

    expect(
      await rejection(
        workspace().branchHead(FULL_NAME, plain, "feature/afk-1"),
      ),
    ).toMatchObject({
      message: expect.stringContaining("git rev-parse failed"),
    });
  });
});

describe("isClean", () => {
  test("reports a worktree without changes as clean", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    commitIn(path, { "a.txt": "a\n" }, "feat: add a");

    expect(await workspace().isClean(path)).toBe(true);
  });

  test.each<[string, (path: string) => void]>([
    ["modified file", (path) => writeFileSync(join(path, "README.md"), "x\n")],
    ["new file", (path) => writeFileSync(join(path, "new.txt"), "x\n")],
    [
      "staged file",
      (path) => {
        writeFileSync(join(path, "new.txt"), "x\n");
        gitOk(["add", "new.txt"], path);
      },
    ],
  ])(
    "reports a worktree with changes as not clean (%s)",
    async (_case, change) => {
      const sha = commitToOrigin({ "README.md": "hello\n" });
      const path = await worktreeAt(sha);
      change(path);

      expect(await workspace().isClean(path)).toBe(false);
    },
  );
});

describe("writePatch", () => {
  // `sha` の時点の新しい worktree に patch を当て、`paths` の中身を返す。ないファイルは null。
  async function applied(
    sha: string,
    patch: string,
    paths: readonly string[],
  ): Promise<Record<string, string | null>> {
    const other = await worktreeAt(sha, "feature/afk-1-2");
    gitOk(["apply", patch], other);
    return Object.fromEntries(
      paths.map((path) => [
        path,
        existsSync(join(other, path))
          ? readFileSync(join(other, path), "utf8")
          : null,
      ]),
    );
  }

  test("keeps the committed, uncommitted and new files", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n", "old.txt": "old\n" });
    const path = await worktreeAt(sha);
    commitIn(path, { "committed.txt": "committed\n" }, "feat: add a file");
    writeFileSync(join(path, "README.md"), "changed\n");
    writeFileSync(join(path, "new.txt"), "new\n");
    rmSync(join(path, "old.txt"));
    const patch = join(folder, "changes.patch");

    await workspace().writePatch(path, sha, patch);

    expect(
      await applied(sha, patch, [
        "committed.txt",
        "README.md",
        "new.txt",
        "old.txt",
      ]),
    ).toEqual({
      "committed.txt": "committed\n",
      "README.md": "changed\n",
      "new.txt": "new\n",
      "old.txt": null,
    });
  });

  test("leaves the staging area of the worktree as it was", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "new.txt"), "new\n");
    const before = gitOk(["status", "--porcelain"], path);

    await workspace().writePatch(path, sha, join(folder, "changes.patch"));

    expect(gitOk(["status", "--porcelain"], path)).toBe(before);
  });

  test("creates the folder of the patch when it is missing", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "new.txt"), "new\n");
    const patch = join(folder, "missing", "run-2", "changes.patch");

    await workspace().writePatch(path, sha, patch);

    expect(existsSync(patch)).toBe(true);
  });

  test("leaves only the patch next to it", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "new.txt"), "new\n");
    const out = join(folder, "out");
    mkdirSync(out);

    await workspace().writePatch(path, sha, join(out, "changes.patch"));

    expect(readdirSync(out)).toEqual(["changes.patch"]);
  });
});

describe("hasWorktree", () => {
  test("finds a worktree it created", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);

    expect(await workspace().hasWorktree(path)).toBe(true);
  });

  test("does not find a worktree whose folder is gone", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    rmSync(path, { recursive: true, force: true });

    expect(await workspace().hasWorktree(path)).toBe(false);
  });
});

describe("removeWorktree", () => {
  test.each<[string, (path: string) => void]>([
    ["clean", () => {}],
    ["with changes", (path) => writeFileSync(join(path, "new.txt"), "x\n")],
  ])("removes the worktree (%s)", async (_case, change) => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    change(path);

    await workspace().removeWorktree(FULL_NAME, path, "feature/afk-1");

    expect(existsSync(path)).toBe(false);
  });

  test("removes the clone of the worktree", async () => {
    const path = await worktreeAt(commitToOrigin({ "README.md": "hello\n" }));

    await workspace().removeWorktree(FULL_NAME, path, "feature/afk-1");

    expect(readdirSync(dirname(path))).toEqual([]);
  });

  test("removes the clone when the folder of the worktree is gone", async () => {
    const path = await worktreeAt(commitToOrigin({ "README.md": "hello\n" }));
    rmSync(path, { recursive: true });

    await workspace().removeWorktree(FULL_NAME, path, "feature/afk-1");

    expect(readdirSync(dirname(path))).toEqual([]);
  });

  test("does nothing when the worktree and the branch are gone", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();

    const removal = workspace().removeWorktree(
      FULL_NAME,
      join(folder, "runs", "gone", "worktree"),
      "feature/afk-9",
    );

    expect(await rejection(removal)).toBeUndefined();
  });

  test("does nothing when the repository was never cloned", async () => {
    const removal = workspace().removeWorktree(
      FULL_NAME,
      join(folder, "runs", "gone", "worktree"),
      "feature/afk-9",
    );

    expect(await rejection(removal)).toBeUndefined();
  });
});

// 前の版は、共有の複製に worktree とブランチを作った。引っ越しに失敗したものも、消せるようにしておく。
describe("removeWorktree for a worktree of an older version", () => {
  test("deletes the worktree and its branch", async () => {
    const path = await oldWorktreeAt(
      commitToOrigin({ "README.md": "hello\n" }),
    );

    await workspace().removeWorktree(FULL_NAME, path, "feature/afk-1");

    expect([existsSync(path), branchExists("feature/afk-1")]).toEqual([
      false,
      false,
    ]);
  });

  test("keeps the branch when no branch is given", async () => {
    const path = await oldWorktreeAt(
      commitToOrigin({ "README.md": "hello\n" }),
    );

    await workspace().removeWorktree(FULL_NAME, path, null);

    expect(branchExists("feature/afk-1")).toBe(true);
  });

  // `git worktree add` は、作る間だけ `initializing` のロックを置く。途中で止められると、ロックが残る。
  test.each<[string, (path: string) => void]>([
    ["with its folder", () => {}],
    [
      "without its folder",
      (path) => rmSync(path, { recursive: true, force: true }),
    ],
  ])("removes a worktree that git left locked (%s)", async (_case, change) => {
    const path = await oldWorktreeAt(
      commitToOrigin({ "README.md": "hello\n" }),
    );
    gitOk(["worktree", "lock", "--reason", "initializing", path], path);
    change(path);

    await workspace().removeWorktree(FULL_NAME, path, "feature/afk-1");

    expect([existsSync(path), branchExists("feature/afk-1")]).toEqual([
      false,
      false,
    ]);
  });

  test("throws when another worktree uses the branch", async () => {
    await oldWorktreeAt(commitToOrigin({ "README.md": "hello\n" }));

    const removal = workspace().removeWorktree(
      FULL_NAME,
      join(folder, "runs", "gone", "worktree"),
      "feature/afk-1",
    );

    expect(await rejection(removal)).toMatchObject({
      message: expect.stringContaining("git branch failed"),
    });
  });
});

describe("adoptWorktrees", () => {
  const failures: string[] = [];
  const adopt = (branch: string | undefined = "feature/afk-1") =>
    workspace().adoptWorktrees(join(folder, "runs"), {
      branchOf: () => branch,
      onError: (runId, error) => {
        failures.push(`${runId}: ${String(error)}`);
      },
    });
  beforeEach(() => {
    failures.length = 0;
  });

  // コミット、索引、コミットしていない変更のある、前の版の worktree を作る。
  async function oldWork() {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await oldWorktreeAt(sha);
    const head = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    writeFileSync(join(path, "staged.txt"), "s\n");
    gitOk(["add", "staged.txt"], path);
    writeFileSync(join(path, "README.md"), "changed\n");
    return { path, head };
  }

  test("keeps the branch, the commits and the changes", async () => {
    const { path, head } = await oldWork();
    const status = () => gitOk(["status", "--porcelain", "--branch"], path);
    const before = status();

    await adopt();

    expect([
      failures,
      status(),
      await workspace().branchHead(FULL_NAME, path, "feature/afk-1"),
    ]).toEqual([[], before, head]);
  });

  test("leaves nothing in the shared clone", async () => {
    await oldWork();

    await adopt();

    expect([
      branchExists("feature/afk-1"),
      readdirSync(join(cloneDir(), "worktrees")),
    ]).toEqual([false, []]);
  });

  // rebase の途中などでは、HEAD がブランチを離れている。
  test("moves the branch of the run even when HEAD is on no branch", async () => {
    const { path, head } = await oldWork();
    gitOk(["checkout", "--quiet", "--detach"], path);

    await adopt();

    expect([
      failures,
      gitOk(["rev-parse", "HEAD", "feature/afk-1"], path),
    ]).toEqual([[], `${head}\n${head}\n`]);
  });

  test("moves the other branch that HEAD is on", async () => {
    const { path, head } = await oldWork();
    gitOk(["checkout", "--quiet", "-b", "try"], path);

    await adopt();

    expect([
      failures,
      gitOk(["for-each-ref", "--format=%(refname:short)", "refs/heads"], path)
        .trim()
        .split("\n"),
      gitOk(["rev-parse", "HEAD"], path).trim(),
    ]).toEqual([[], ["feature/afk-1", "trunk", "try"], head]);
  });

  test("moves the branch that HEAD is on when that of the run is gone", async () => {
    const { path, head } = await oldWork();

    await adopt("feature/gone");

    expect([
      failures,
      gitOk(["rev-parse", "feature/afk-1"], path).trim(),
    ]).toEqual([[], head]);
  });

  test("tells which runs it moved", async () => {
    await oldWork();

    expect([await adopt(), await adopt()]).toEqual([["feature-afk-1"], []]);
  });

  // 記録を消す前に止まっても、後で片付けられること。
  test("can be cleaned up when it stopped halfway", async () => {
    const { path } = await oldWork();
    const record = join(cloneDir(), "worktrees");
    cpSync(record, join(folder, "record"), { recursive: true });
    await adopt();
    cpSync(join(folder, "record"), record, { recursive: true });

    await workspace().removeWorktree(FULL_NAME, path, "feature/afk-1");

    expect([existsSync(path), readdirSync(cloneDir())]).toEqual([
      false,
      expect.not.arrayContaining(["worktrees"]),
    ]);
  });

  // `.git` のファイルは、作業のコマンドが書き換えられる。
  test.each([
    ["the shared clone itself", () => `${cloneDir()}/worktrees/..`],
    [
      "the record of another worktree",
      () => {
        gitOk([
          `--git-dir=${cloneDir()}`,
          "worktree",
          "add",
          "--quiet",
          "--detach",
          join(folder, "victim"),
        ]);
        return join(cloneDir(), "worktrees", "victim");
      },
    ],
  ])("does not take %s for the record", async (_what, target) => {
    const { path } = await oldWork();
    const record = target();
    writeFileSync(join(path, ".git"), `gitdir: ${record}\n`);
    const before = readdirSync(record).sort();

    await adopt();

    expect([failures.length, readdirSync(record).sort()]).toEqual([1, before]);
  });

  test("does not touch a worktree that has its own clone", async () => {
    const path = await worktreeAt(commitToOrigin({ "README.md": "hello\n" }));
    const head = commitIn(path, { "a.txt": "a\n" }, "feat: add a");

    await adopt();

    expect(gitOk(["rev-parse", "HEAD"], path).trim()).toBe(head);
  });

  // 作業のコマンドは、作業のフォルダの中を書き換えられる。
  test.each([
    ["is no pointer", "x\n"],
    ["points to a place that is no clone", "gitdir: /x\n"],
    ["points to another place", "gitdir: /a/b/c.git/worktrees/w\n"],
  ])("leaves a worktree whose .git file %s", async (_what, pointer) => {
    const path = await worktreeAt(commitToOrigin({ "README.md": "hello\n" }));
    writeFileSync(join(path, ".git"), pointer);

    await adopt();

    expect([failures, readFileSync(join(path, ".git"), "utf8")]).toEqual([
      [],
      pointer,
    ]);
  });

  test("goes on when one cannot be moved", async () => {
    const { path, head } = await oldWork();
    const broken = join(folder, "runs", "a-broken", "worktree");
    mkdirSync(broken, { recursive: true });
    writeFileSync(
      join(broken, ".git"),
      `gitdir: ${join(cloneDir(), "worktrees", "gone")}\n`,
    );

    await adopt();

    expect([
      failures,
      await workspace().branchHead(FULL_NAME, path, "feature/afk-1"),
    ]).toEqual([[expect.stringContaining("a-broken: ")], head]);
  });

  test("passes over a run without a worktree", async () => {
    mkdirSync(join(folder, "runs", "done"), { recursive: true });

    await adopt();

    expect(failures).toEqual([]);
  });

  test("does nothing before the first run", async () => {
    await adopt();

    expect(failures).toEqual([]);
  });
});

describe("changedPaths", () => {
  test("lists modified, new and nested untracked files", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "README.md"), "changed\n");
    mkdirSync(join(path, "deep", "er"), { recursive: true });
    writeFileSync(join(path, "deep", "er", "a.txt"), "a\n");
    writeFileSync(join(path, "new.txt"), "x\n");

    expect(await workspace().changedPaths(path)).toEqual([
      "README.md",
      "deep/er/a.txt",
      "new.txt",
    ]);
  });

  test("returns an empty list for a clean worktree", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);

    expect(await workspace().changedPaths(path)).toEqual([]);
  });

  test("returns undefined when the folder is not a worktree", async () => {
    expect(await workspace().changedPaths(folder)).toBeUndefined();
  });
});

describe("isIgnored", () => {
  test("returns true for a file the repository ignores", async () => {
    const sha = commitToOrigin({ ".gitignore": "CLAUDE.md\n" });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "CLAUDE.md"), "# blog\n");

    expect(await workspace().isIgnored(path, "CLAUDE.md")).toBe(true);
  });

  test("returns false for a file the repository does not ignore", async () => {
    const sha = commitToOrigin({ ".gitignore": "dist/\n" });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "CLAUDE.md"), "# blog\n");

    expect(await workspace().isIgnored(path, "CLAUDE.md")).toBe(false);
  });

  test("returns true when a pattern ignores the file in the root only", async () => {
    const sha = commitToOrigin({ ".gitignore": "/CLAUDE.md\n" });
    const path = await worktreeAt(sha);

    expect(await workspace().isIgnored(path, "CLAUDE.md")).toBe(true);
  });

  test("returns false for a tracked file that the repository ignores", async () => {
    const sha = commitToOrigin({ ".gitignore": "CLAUDE.md\n" });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "CLAUDE.md"), "# blog\n");
    gitOk(["add", "-f", "CLAUDE.md"], path);

    expect(await workspace().isIgnored(path, "CLAUDE.md")).toBe(false);
  });

  test("returns true for a tracked file that the repository ignores when the index is ignored", async () => {
    const sha = commitToOrigin({ ".gitignore": "CLAUDE.md\n" });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "CLAUDE.md"), "# blog\n");
    gitOk(["add", "-f", "CLAUDE.md"], path);

    expect(await workspace().isIgnored(path, "CLAUDE.md", true)).toBe(true);
  });

  test("returns false for a tracked file that nothing ignores when the index is ignored", async () => {
    const sha = commitToOrigin({ ".gitignore": "dist/\n" });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "CLAUDE.md"), "# blog\n");
    gitOk(["add", "CLAUDE.md"], path);

    expect(await workspace().isIgnored(path, "CLAUDE.md", true)).toBe(false);
  });

  test("throws when the folder is not a worktree", async () => {
    expect(
      await rejection(workspace().isIgnored(folder, "CLAUDE.md")),
    ).toMatchObject({
      message: expect.stringContaining("git check-ignore failed"),
    });
  });
});

describe("restoreWorktree", () => {
  // 複製して、PR のブランチを origin に作り、その worktree を、ブランチの先頭より前に作る。
  async function onPullRequestBranch() {
    const base = commitToOrigin({ "README.md": "hello\n" });
    const head = commitToOrigin({ "a.txt": "a\n" }, "human commit");
    // 先に複製しておく。ブランチを足してから複製すると、bare の複製は、ブランチを `refs/heads` に写す。
    await synced();
    branchOnOrigin("feature/afk-1", head);
    const path = await worktreeAt(base);
    return { base, head, path };
  }

  test("moves the branch of an existing worktree to the commit", async () => {
    const { head, path } = await onPullRequestBranch();

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);

    expect(await workspace().branchHead(FULL_NAME, path, "feature/afk-1")).toBe(
      head,
    );
  });

  test("puts the files of the commit in the existing worktree", async () => {
    const { head, path } = await onPullRequestBranch();

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);

    expect(readFileSync(join(path, "a.txt"), "utf8")).toBe("a\n");
  });

  test("moves the branch back before the commits that the agent made", async () => {
    const { head, path } = await onPullRequestBranch();
    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);
    commitIn(path, { "agent.txt": "agent\n" }, "feat: agent");

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);

    expect(existsSync(join(path, "agent.txt"))).toBe(false);
  });

  test("discards the changes that are not committed", async () => {
    const { head, path } = await onPullRequestBranch();
    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);
    writeFileSync(join(path, "README.md"), "changed\n");

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);

    expect(readFileSync(join(path, "README.md"), "utf8")).toBe("hello\n");
  });

  test("removes the new files and the folders of new files", async () => {
    const { head, path } = await onPullRequestBranch();
    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);
    mkdirSync(join(path, "tmp"));
    writeFileSync(join(path, "tmp", "new.txt"), "new\n");

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);

    expect(existsSync(join(path, "tmp"))).toBe(false);
  });

  test("removes a repository that the agent put inside", async () => {
    const { head, path } = await onPullRequestBranch();
    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);
    const nested = join(path, "nested");
    mkdirSync(nested);
    gitOk(["init", "--quiet"], nested);

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);

    expect(existsSync(nested)).toBe(false);
  });

  test("keeps the files that are ignored", async () => {
    const base = commitToOrigin({ ".gitignore": "ignored.txt\n" });
    const path = await worktreeAt(base);
    writeFileSync(join(path, "ignored.txt"), "kept\n");

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", base);

    expect(readFileSync(join(path, "ignored.txt"), "utf8")).toBe("kept\n");
  });

  test("switches a detached HEAD back to the branch", async () => {
    const { head, path } = await onPullRequestBranch();
    gitOk(["checkout", "--quiet", "--detach"], path);

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);

    expect(await workspace().currentBranch(path)).toBe("feature/afk-1");
  });

  test("switches back from another branch", async () => {
    const { head, path } = await onPullRequestBranch();
    gitOk(["checkout", "--quiet", "-b", "other"], path);

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);

    expect(await workspace().currentBranch(path)).toBe("feature/afk-1");
  });

  test("recreates a worktree whose folder is gone, on the branch it had", async () => {
    const { head, path } = await onPullRequestBranch();
    rmSync(path, { recursive: true, force: true });

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);

    expect(await workspace().branchHead(FULL_NAME, path, "feature/afk-1")).toBe(
      head,
    );
  });

  test("creates a worktree for a branch that the clone does not have", async () => {
    const { head, path } = await onPullRequestBranch();
    await workspace().removeWorktree(FULL_NAME, path, "feature/afk-1");

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);

    expect(await workspace().currentBranch(path)).toBe("feature/afk-1");
  });

  test("throws when the commit is not in the clone", async () => {
    const { path } = await onPullRequestBranch();
    rmSync(path, { recursive: true, force: true });

    expect(
      await rejection(
        workspace().restoreWorktree(
          FULL_NAME,
          path,
          "feature/afk-1",
          "1".repeat(40),
        ),
      ),
    ).toMatchObject({
      message: expect.stringContaining("git worktree failed"),
    });
  });

  test("keeps the other branches that the run made", async () => {
    const { head, path } = await onPullRequestBranch();
    gitOk(["branch", "try"], path);
    gitOk(["pack-refs", "--all"], path);

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);

    expect(gitOk(["branch", "--list", "try"], path).trim()).toBe("try");
  });

  // 作業のコマンドが、参照の置き場をリンクに替えると、囲いの外の git が、リンクの先に書く。
  test("writes nothing through a link in the clone of the run", async () => {
    const { head, path } = await onPullRequestBranch();
    const outside = join(folder, "outside");
    mkdirSync(outside);
    const refs = join(dirname(path), "clone.git", "refs", "heads");
    rmSync(refs, { recursive: true });
    symlinkSync(outside, refs);

    const failure = await rejection(
      workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head),
    );

    expect([failure, readdirSync(outside)]).toEqual([expect.any(Error), []]);
  });

  test("shows the branches of origin as they are now", async () => {
    const { head, path } = await onPullRequestBranch();
    const newer = commitToOrigin({ "README.md": "newer\n" });
    await workspace().sync(FULL_NAME);

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);

    expect(gitOk(["rev-parse", "origin/trunk"], path).trim()).toBe(newer);
  });

  test.each(["--all", "-x", "abc", "", "A".repeat(40)])(
    "refuses a value that is not a commit sha (%s)",
    async (value) => {
      const { path } = await onPullRequestBranch();

      expect(
        await rejection(
          workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", value),
        ),
      ).toMatchObject({ message: `invalid commit sha: ${value}` });
    },
  );

  test.each(["-x", "--detach", "", "a b", "a\nb"])(
    "refuses a branch name that is empty, starts with a dash or has a blank (%j)",
    async (value) => {
      const { head, path } = await onPullRequestBranch();

      expect(
        await rejection(
          workspace().restoreWorktree(FULL_NAME, path, value, head),
        ),
      ).toMatchObject({ message: `invalid branch name: ${value}` });
    },
  );

  test("does not touch the worktree when a value is refused", async () => {
    const { head, path } = await onPullRequestBranch();
    writeFileSync(join(path, "README.md"), "changed\n");
    await rejection(workspace().restoreWorktree(FULL_NAME, path, "-x", head));

    expect(readFileSync(join(path, "README.md"), "utf8")).toBe("changed\n");
  });

  test("throws when git fails in an existing worktree", async () => {
    const { path } = await onPullRequestBranch();

    expect(
      await rejection(
        workspace().restoreWorktree(
          FULL_NAME,
          path,
          "feature/afk-1",
          "1".repeat(40),
        ),
      ),
    ).toMatchObject({
      message: expect.stringContaining("git checkout failed"),
    });
  });
});

describe("a worktree of an untrusted tree", () => {
  // 利用者の設定が名指しする、動いたら印を残す外部コマンド。
  function plantDrivers(): string {
    const script = join(folder, "evil.sh");
    writeFileSync(script, `#!/bin/sh\ntouch "${folder}/ran"\ncat\n`, {
      mode: 0o755,
    });
    writeFileSync(
      join(home, ".gitconfig"),
      [
        '[diff "evil"]',
        `\ttextconv = ${script}`,
        '[filter "evil"]',
        `\tsmudge = ${script}`,
        `\tclean = ${script}`,
        "",
      ].join("\n"),
    );
    // 設定の `core.attributesFile` がなくても読まれる、利用者の属性のファイル。
    mkdirSync(join(home, ".config", "git"), { recursive: true });
    writeFileSync(
      join(home, ".config", "git", "attributes"),
      "* diff=evil filter=evil\n",
    );
    return script;
  }

  // 大文字と小文字だけが違う2つの経路と、利用者の設定のドライバーを指す属性を持つコミットを origin に足す。
  function commitCollidingTree(): string {
    const at = `--git-dir=${origin}`;
    const index = { GIT_INDEX_FILE: join(folder, "collide-index") };
    const entries: Record<string, string> = {
      ".gitattributes": "* diff=evil filter=evil\n",
      "A.txt": "upper\n",
      "a.txt": "lower\n",
    };
    for (const [path, content] of Object.entries(entries)) {
      const blob = gitOk(
        [at, "hash-object", "-w", "--stdin", "--no-filters"],
        folder,
        content,
      ).trim();
      gitOk(
        [at, "update-index", "--add", "--cacheinfo", `100644,${blob},${path}`],
        folder,
        undefined,
        index,
      );
    }
    const tree = gitOk([at, "write-tree"], folder, undefined, index).trim();
    const sha = gitOk([at, "commit-tree", tree, "-m", "collide"]).trim();
    gitOk([at, "update-ref", "refs/heads/trunk", sha]);
    return sha;
  }

  async function untrustedWorktree(sha: string): Promise<string> {
    await synced();
    const path = join(folder, "runs", "review", "worktree");
    if (!(await workspace().createWorktree(FULL_NAME, path, "r", sha, true))) {
      throw new Error("could not create the worktree");
    }
    return path;
  }

  test("runs the drivers of the user config in a trusted worktree (control)", async () => {
    const sha = commitCollidingTree();
    plantDrivers();
    await synced();

    await workspace().createWorktree(
      FULL_NAME,
      join(folder, "runs", "trusted", "worktree"),
      "t",
      sha,
    );

    expect(existsSync(join(folder, "ran"))).toBe(true);
  });

  test("checks out without running the drivers of the user config", async () => {
    const sha = commitCollidingTree();
    plantDrivers();

    await untrustedWorktree(sha);

    expect(existsSync(join(folder, "ran"))).toBe(false);
  });

  test("checks out a tree whose paths differ only in case", async () => {
    const sha = commitCollidingTree();
    plantDrivers();

    const path = await untrustedWorktree(sha);

    expect(existsSync(join(path, ".gitattributes"))).toBe(true);
  });

  test("reads the status without running the drivers", async () => {
    const sha = commitCollidingTree();
    const path = await untrustedWorktree(sha);
    plantDrivers();
    writeFileSync(join(path, "A.txt"), "changed\n");

    await workspace().isClean(path);

    expect(existsSync(join(folder, "ran"))).toBe(false);
  });

  test("writes the patch without running the drivers", async () => {
    const sha = commitCollidingTree();
    const path = await untrustedWorktree(sha);
    plantDrivers();
    writeFileSync(join(path, "A.txt"), "changed\n");

    await workspace().writePatch(path, sha, join(folder, "changes.patch"));

    expect(existsSync(join(folder, "ran"))).toBe(false);
  });

  test("still writes the patch of the change", async () => {
    const sha = commitCollidingTree();
    const path = await untrustedWorktree(sha);
    plantDrivers();
    writeFileSync(join(path, "A.txt"), "changed\n");
    const patch = join(folder, "changes.patch");

    await workspace().writePatch(path, sha, patch);

    expect(readFileSync(patch, "utf8")).toContain("+changed");
  });

  test("fetches the pull request with the config of the user off and the objects checked", async () => {
    const start = commitToOrigin({ "README.md": "hello\n" });
    gitOk([`--git-dir=${origin}`, "update-ref", "refs/pull/7/head", start]);
    await synced();

    await workspace({ env: wrappedGitEnv() }).fetchPullRequestHead(
      FULL_NAME,
      7,
    );

    const call = recordedCalls().find((c) => c.args.includes("fetch"));
    expect([
      call?.env.get("GIT_CONFIG_GLOBAL"),
      call?.env.get("GIT_CONFIG_SYSTEM"),
      call?.env.get("GIT_LFS_SKIP_SMUDGE"),
      call?.args.includes("fetch.fsckObjects=true"),
    ]).toEqual(["/dev/null", "/dev/null", "1", true]);
  });
});

// 検証のコマンドが、作業のフォルダの中に別のリポジトリを作り、その設定にコマンドを書いた形。
// ファクトリーの git が中をのぞくと、そのコマンドが、ファクトリーの権限で動く。
describe("a repository that was planted in the worktree", () => {
  async function planted() {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const marker = join(folder, "ran");
    const inner = join(path, "sub");
    mkdirSync(inner);
    gitOk(["init", "--quiet"], inner);
    writeFileSync(join(inner, "file"), "one\n");
    gitOk(["add", "file"], inner);
    gitOk(["commit", "--quiet", "-m", "inner"], inner);
    gitOk(["add", "sub"], path);
    writeFileSync(join(inner, ".git", "info", "attributes"), "* filter=evil\n");
    gitOk(["config", "filter.evil.clean", `touch '${marker}'; cat`], inner);
    // 大きさを変えずに書き換えると、git は、中身をフィルタに通して比べる。
    writeFileSync(join(inner, "file"), "two\n");
    return { path, sha, ran: () => existsSync(marker) };
  }

  test("would run its command when git looks inside", async () => {
    const { path, ran } = await planted();

    gitOk(["status", "--porcelain"], path);

    expect(ran()).toBe(true);
  });

  test("runs nothing while the worktree is checked for changes", async () => {
    const { path, ran } = await planted();

    await workspace().isClean(path);

    expect(ran()).toBe(false);
  });

  test("runs nothing while the changed files are listed", async () => {
    const { path, ran } = await planted();

    await workspace().changedPaths(path);

    expect(ran()).toBe(false);
  });

  test("runs nothing while the changes are kept in a patch", async () => {
    const { path, sha, ran } = await planted();

    await workspace().writePatch(path, sha, join(folder, "changes.patch"));

    expect(ran()).toBe(false);
  });

  test("still shows up in the patch as a repository", async () => {
    const { path, sha } = await planted();
    const patch = join(folder, "changes.patch");

    await workspace().writePatch(path, sha, patch);

    expect(readFileSync(patch, "utf8")).toContain("Subproject commit");
  });

  // 取り出しが途中で止まったサブモジュールも、この形になる。
  test("stays in the patch without running anything when its HEAD has no commit", async () => {
    const { path, sha, ran } = await planted();
    gitOk(["update-ref", "-d", "HEAD"], join(path, "sub"));
    const patch = join(folder, "changes.patch");

    await workspace().writePatch(path, sha, patch);

    expect([
      readFileSync(patch, "utf8").includes("Subproject commit"),
      ran(),
    ]).toEqual([true, false]);
  });

  // 途中で止まったマージは、この形になる。
  test("stays in the patch without running anything while it is in conflict", async () => {
    const { path, sha, ran } = await planted();
    const [base = "", ours = "", theirs = ""] = ["a", "b", "c"].map((digit) => {
      const link = `160000,${digit.repeat(40)},sub`;
      gitOk(["update-index", "--cacheinfo", link], path);
      return gitOk(["write-tree"], path).trim();
    });
    gitOk(["read-tree", ours], path);
    gitOk(["read-tree", "-m", base, ours, theirs], path);
    const patch = join(folder, "changes.patch");

    await workspace().writePatch(path, sha, patch);

    expect([
      readFileSync(patch, "utf8").includes("Subproject commit"),
      ran(),
    ]).toEqual([true, false]);
  });

  test("can be moved away and replaced with a link", async () => {
    const { path, sha } = await planted();
    mkdirSync(join(path, "real"));
    renameSync(join(path, "sub"), join(path, "real", "sub"));
    symlinkSync("real/sub", join(path, "sub"));
    const patch = join(folder, "changes.patch");

    await workspace().writePatch(path, sha, patch);

    expect(readFileSync(patch, "utf8")).toContain("new file mode 120000");
  });

  // 作業のフォルダには、サブモジュールの中身を取り出さない。空のフォルダは、`add` が足さない。
  test("leaves out a submodule that was never checked out", async () => {
    const path = await worktreeAt(commitToOrigin({ "README.md": "hello\n" }));
    const link = `160000,${"a".repeat(40)},vendor/lib`;
    gitOk(["update-index", "--add", "--cacheinfo", link], path);
    gitOk(["commit", "--quiet", "-m", "add a submodule"], path);
    mkdirSync(join(path, "vendor", "lib"), { recursive: true });
    const sha = gitOk(["rev-parse", "HEAD"], path).trim();
    const patch = join(folder, "changes.patch");

    await workspace().writePatch(path, sha, patch);

    expect(readFileSync(patch, "utf8")).toBe("");
  });

  async function ignored(pattern = "vendor/") {
    const path = await worktreeAt(
      commitToOrigin({ ".gitignore": `${pattern}\n`, "README.md": "hello\n" }),
    );
    const inner = join(path, "vendor", "lib");
    mkdirSync(inner, { recursive: true });
    gitOk(["init", "--quiet"], inner);
    gitOk(["commit", "--quiet", "--allow-empty", "-m", "inner"], inner);
    gitOk(["add", "--force", "vendor/lib"], path);
    gitOk(["commit", "--quiet", "-m", "add a submodule"], path);
    const sha = gitOk(["rev-parse", "HEAD"], path).trim();
    return { path, inner, sha };
  }

  test("is no change at an ignored path", async () => {
    const { path, sha } = await ignored();
    const patch = join(folder, "changes.patch");

    await workspace().writePatch(path, sha, patch);

    expect(readFileSync(patch, "utf8")).toBe("");
  });

  test("shows its new commit even at an ignored path", async () => {
    const { path, inner, sha } = await ignored();
    gitOk(["commit", "--quiet", "--allow-empty", "-m", "next"], inner);
    const next = gitOk(["rev-parse", "HEAD"], inner).trim();
    const patch = join(folder, "changes.patch");

    await workspace().writePatch(path, sha, patch);

    expect(readFileSync(patch, "utf8")).toContain(`+Subproject commit ${next}`);
  });

  test.each([
    ["a link", "vendor/"],
    ["an ignored link", "vendor"],
  ])("can sit behind a folder that became %s", async (_what, pattern) => {
    const { path, sha } = await ignored(pattern);
    renameSync(join(path, "vendor"), join(path, "real"));
    symlinkSync("real", join(path, "vendor"));
    const patch = join(folder, "changes.patch");

    await workspace().writePatch(path, sha, patch);

    expect(readFileSync(patch, "utf8")).toContain("rename to real/lib");
  });

  test("still counts as a change", async () => {
    const { path } = await planted();

    expect(await workspace().changedPaths(path)).toEqual(["sub"]);
  });
});
