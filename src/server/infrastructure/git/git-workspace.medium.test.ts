import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";
import {
  createProcessRegistry,
  type ProcessRegistry,
} from "@/server/infrastructure/process/process-registry";

// テストの上限。git はすぐ終わるが、負荷の高い CI でも間に合う長さにする。
const TIMEOUT_MS = 10_000;

const FULL_NAME = "acme/blog";

let folder: string;
let home: string;
let origin: string;
let seed: string;
let repos: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "git-workspace-"));
  home = join(folder, "home");
  origin = join(folder, "origin.git");
  seed = join(folder, "seed");
  repos = join(folder, "repos");
  mkdirSync(home);
  mkdirSync(seed);
  gitOk(["init", "--quiet", "--bare", "--initial-branch=trunk", origin]);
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

// テストの準備と確かめのために git を動かし、標準出力を返す。失敗したら、テストを止める。
function gitOk(args: readonly string[], cwd = folder): string {
  const result = Bun.spawnSync(["git", ...args], { cwd, env: testGitEnv() });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString();
}

// origin に、`files` の変更を1つのコミットにして足し、その SHA を返す。中身が null のファイルは消す。
// push を使わず、bare の origin に作業フォルダを指定して直接コミットする。
function commitToOrigin(
  files: Readonly<Record<string, string | null>>,
  message = "change",
): string {
  for (const [path, content] of Object.entries(files)) {
    const target = join(seed, path);
    if (content === null) {
      rmSync(target);
    } else {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
  }
  const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
  gitOk([...at, "add", "--all"]);
  gitOk([...at, "commit", "--quiet", "--message", message]);
  return gitOk([...at, "rev-parse", "HEAD"]).trim();
}

// ファクトリーの git に渡す、サーバーの環境。HOME を一時フォルダにして、利用者の git の設定を読ませない。
function serverEnv(): Record<string, string> {
  return { PATH: process.env.PATH ?? "", HOME: home };
}

function workspace(
  options: {
    env?: Record<string, string>;
    cloneUrl?: (fullName: string) => string;
    registry?: ProcessRegistry;
  } = {},
): GitWorkspace {
  return createGitWorkspace({
    reposDir: repos,
    env: options.env ?? serverEnv(),
    timeoutMs: TIMEOUT_MS,
    cloneUrl: options.cloneUrl ?? (() => pathToFileURL(origin).href),
    ...(options.registry === undefined ? {} : { registry: options.registry }),
  });
}

// 本物の git の前に置く、偽の git。呼ばれた引数と環境を記録し、`body` を実行してから本物の git に渡す。
function wrappedGitEnv(body = ""): Record<string, string> {
  const bin = join(folder, "bin");
  mkdirSync(bin, { recursive: true });
  const realGit = Bun.which("git");
  writeFileSync(
    join(bin, "git"),
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> "${folder}/calls"`,
      `printf '%s %s\\n' "\${GIT_TERMINAL_PROMPT-unset}" "\${GH_TOKEN-unset}" >> "${folder}/env"`,
      body,
      `exec "${realGit}" "$@"`,
    ].join("\n"),
    { mode: 0o755 },
  );
  return { ...serverEnv(), PATH: `${bin}:${process.env.PATH ?? ""}` };
}

// 引数に `subcommand` があるときだけ失敗する、偽の git の本文。
function failing(subcommand: string): string {
  return [
    'for arg; do if [ "$arg" = ' + subcommand + " ]; then",
    "echo 'fake failure' >&2; exit 1",
    "fi; done",
  ].join("\n");
}

function callsTo(subcommand: string): string[] {
  return readFileSync(join(folder, "calls"), "utf8")
    .split("\n")
    .filter((call) => call.split(" ").includes(subcommand));
}

// git の見つからない PATH の環境。
function envWithoutGit(): Record<string, string> {
  const empty = join(folder, "empty-bin");
  mkdirSync(empty, { recursive: true });
  return { PATH: empty, HOME: home };
}

async function synced(git: GitWorkspace = workspace()): Promise<string> {
  const result = await git.sync(FULL_NAME);
  if (!result.ok) throw new Error(result.detail);
  return result.sha;
}

// 複製して、`sha` から worktree を作り、そのパスを返す。
async function worktreeAt(
  sha: string,
  branch = "feature/afk-1",
  git: GitWorkspace = workspace(),
): Promise<string> {
  await synced(git);
  const path = join(folder, "runs", branch.replaceAll("/", "-"), "worktree");
  if (!(await git.createWorktree(FULL_NAME, path, branch, sha))) {
    throw new Error("could not create the worktree");
  }
  return path;
}

// エージェントの代わりに、worktree でコミットする。
function commitIn(
  worktree: string,
  files: Readonly<Record<string, string>>,
  message: string,
): string {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(worktree, path)), { recursive: true });
    writeFileSync(join(worktree, path), content);
  }
  gitOk(["add", "--all"], worktree);
  gitOk(["commit", "--quiet", "--message", message], worktree);
  return gitOk(["rev-parse", "HEAD"], worktree).trim();
}

// 約束が投げた値を返す。投げなければ undefined。
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

function branchExists(branch: string): boolean {
  const clone = join(repos, "acme", "blog.git");
  return (
    gitOk([`--git-dir=${clone}`, "branch", "--list", branch]).trim() !== ""
  );
}

describe("sync", () => {
  test("clones the repository and returns the default branch and its commit", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });

    expect(await workspace().sync(FULL_NAME)).toEqual({
      ok: true,
      defaultBranch: "trunk",
      sha,
    });
  });

  test("keeps the clone under the owner and the name", async () => {
    commitToOrigin({ "README.md": "hello\n" });

    await workspace().sync(FULL_NAME);

    expect(existsSync(join(repos, "acme", "blog.git", "HEAD"))).toBe(true);
  });

  test("fetches the new commit on the next sync", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    const next = commitToOrigin({ "README.md": "hello again\n" });

    expect(await git.sync(FULL_NAME)).toEqual({
      ok: true,
      defaultBranch: "trunk",
      sha: next,
    });
  });

  test("keeps the fetched commit readable", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    const next = commitToOrigin({ "README.md": "hello again\n" });
    await git.sync(FULL_NAME);

    expect(await git.readFile(FULL_NAME, next, "README.md")).toBe(
      "hello again\n",
    );
  });

  test("reports a missing origin", async () => {
    const git = workspace({
      cloneUrl: () => pathToFileURL(join(folder, "missing.git")).href,
    });

    expect(await git.sync(FULL_NAME)).toEqual({
      ok: false,
      detail: expect.stringContaining("git clone failed"),
    });
  });

  test("reports an origin without a default branch", async () => {
    expect(await workspace().sync(FULL_NAME)).toEqual({
      ok: false,
      detail: "origin has no default branch",
    });
  });

  test.each(["clone", "config", "ls-remote", "fetch"])(
    "reports the failure of git %s",
    async (subcommand) => {
      commitToOrigin({ "README.md": "hello\n" });
      const git = workspace({ env: wrappedGitEnv(failing(subcommand)) });

      expect(await git.sync(FULL_NAME)).toEqual({
        ok: false,
        detail: `git ${subcommand} failed: fake failure`,
      });
    },
  );

  test("reports git that cannot start", async () => {
    commitToOrigin({ "README.md": "hello\n" });

    expect(await workspace({ env: envWithoutGit() }).sync(FULL_NAME)).toEqual({
      ok: false,
      detail: "git clone could not run or did not finish",
    });
  });

  test("clones from GitHub by default", async () => {
    // 本物の GitHub に出ないよう、偽の git は clone の引数を記録して失敗する。
    const env = wrappedGitEnv(failing("clone"));
    const git = createGitWorkspace({
      reposDir: repos,
      env,
      timeoutMs: TIMEOUT_MS,
    });

    await git.sync(FULL_NAME);

    expect(callsTo("clone")[0]).toContain(
      "-- https://github.com/acme/blog.git",
    );
  });

  test.each(["clone", "ls-remote", "fetch"])(
    "lends gh's login to git %s",
    async (subcommand) => {
      commitToOrigin({ "README.md": "hello\n" });

      await workspace({ env: wrappedGitEnv() }).sync(FULL_NAME);

      expect(callsTo(subcommand)[0]).toContain(
        "-c credential.helper= -c credential.helper=!gh auth git-credential",
      );
    },
  );

  test("keeps git from asking for a password", async () => {
    commitToOrigin({ "README.md": "hello\n" });

    await workspace({ env: wrappedGitEnv() }).sync(FULL_NAME);

    expect(
      new Set(
        readFileSync(join(folder, "env"), "utf8")
          .trim()
          .split("\n")
          .map((line) => line.split(" ")[0]),
      ),
    ).toEqual(new Set(["0"]));
  });

  test("does not pass the server's secrets to git", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const env = { ...wrappedGitEnv(), GH_TOKEN: "secret" };

    await workspace({ env }).sync(FULL_NAME);

    expect(
      new Set(
        readFileSync(join(folder, "env"), "utf8")
          .trim()
          .split("\n")
          .map((line) => line.split(" ")[1]),
      ),
    ).toEqual(new Set(["unset"]));
  });

  test("stops git when the registry stops every process", async () => {
    const registry = createProcessRegistry();
    const git = workspace({
      env: wrappedGitEnv("exec sleep 5"),
      registry,
    });

    const pending = git.sync(FULL_NAME);
    registry.stopAll();

    expect(await pending).toEqual({
      ok: false,
      detail: "git clone could not run or did not finish",
    });
  });
});

describe("readFile", () => {
  test("returns the file as it was at the commit", async () => {
    const first = commitToOrigin({ "README.md": "first\n" });
    commitToOrigin({ "README.md": "second\n" });
    await synced();

    expect(await workspace().readFile(FULL_NAME, first, "README.md")).toBe(
      "first\n",
    );
  });

  test.each([
    ["missing file", "nope.md"],
    ["folder", ".claude"],
  ])(
    "returns undefined for a path that is not a file (%s)",
    async (_case, path) => {
      const sha = commitToOrigin({ ".claude/settings.json": "{}\n" });
      await synced();

      expect(await workspace().readFile(FULL_NAME, sha, path)).toBeUndefined();
    },
  );

  test("throws when git cannot start", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await synced();

    const read = workspace({ env: envWithoutGit() }).readFile(
      FULL_NAME,
      sha,
      "README.md",
    );

    expect(await rejection(read)).toEqual(
      new Error("git cat-file could not run or did not finish"),
    );
  });
});

describe("listFiles", () => {
  test("returns every file under the folder with its path from the root", async () => {
    const sha = commitToOrigin({
      ".claude/skills/review/SKILL.md": "skill\n",
      ".claude/skills/review/ref/guide.md": "guide\n",
      ".claude/skills.md": "outside\n",
      "README.md": "hello\n",
    });
    await synced();

    expect(
      await workspace().listFiles(FULL_NAME, sha, ".claude/skills"),
    ).toEqual([
      ".claude/skills/review/SKILL.md",
      ".claude/skills/review/ref/guide.md",
    ]);
  });

  test.each([
    ["missing folder", ".claude/agents"],
    ["file", "README.md"],
  ])(
    "returns nothing for a path that is not a folder (%s)",
    async (_case, dir) => {
      const sha = commitToOrigin({ "README.md": "hello\n" });
      await synced();

      expect(await workspace().listFiles(FULL_NAME, sha, dir)).toEqual([]);
    },
  );
});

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

  test("returns false when the branch already exists", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await worktreeAt(sha, "feature/afk-1", git);

    expect(
      await git.createWorktree(
        FULL_NAME,
        join(folder, "other"),
        "feature/afk-1",
        sha,
      ),
    ).toBe(false);
  });
});

describe("commitsSince", () => {
  test("returns the new commits, oldest first, with their messages", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const first = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    const second = commitIn(
      path,
      { "b.txt": "b\n" },
      "feat: add b\n\nCo-Authored-By: Claude <noreply@anthropic.com>",
    );

    expect(await workspace().commitsSince(path, sha)).toEqual([
      { sha: first, message: "feat: add a" },
      {
        sha: second,
        message:
          "feat: add b\n\nCo-Authored-By: Claude <noreply@anthropic.com>",
      },
    ]);
  });

  test("returns nothing when there is no new commit", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);

    expect(await workspace().commitsSince(path, sha)).toEqual([]);
  });

  test("throws when git fails", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);

    const commits = workspace().commitsSince(path, "0".repeat(40));

    expect(await rejection(commits)).toMatchObject({
      message: expect.stringContaining("git log failed"),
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

describe("changedPaths", () => {
  test("lists the paths that the new commits add, change, move and delete", async () => {
    const sha = commitToOrigin({
      "README.md": "hello\n",
      "old.txt": "old\n",
      "CLAUDE.md": "rules\n",
    });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "README.md"), "changed\n");
    rmSync(join(path, "old.txt"));
    gitOk(["mv", "CLAUDE.md", "docs-CLAUDE.md"], path);
    commitIn(path, { ".claude/settings.json": "{}\n" }, "chore: change");

    expect(await workspace().changedPaths(path, sha)).toEqual([
      ".claude/settings.json",
      "CLAUDE.md",
      "README.md",
      "docs-CLAUDE.md",
      "old.txt",
    ]);
  });

  test("leaves out the changes that are not committed", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "README.md"), "changed\n");

    expect(await workspace().changedPaths(path, sha)).toEqual([]);
  });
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

  test("deletes the local branch", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);

    await workspace().removeWorktree(FULL_NAME, path, "feature/afk-1");

    expect(branchExists("feature/afk-1")).toBe(false);
  });

  test("deletes the branch of a worktree whose folder is gone", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    rmSync(path, { recursive: true, force: true });

    await workspace().removeWorktree(FULL_NAME, path, "feature/afk-1");

    expect(branchExists("feature/afk-1")).toBe(false);
  });

  test("does nothing when the worktree and the branch are gone", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();

    const removal = workspace().removeWorktree(
      FULL_NAME,
      join(folder, "runs", "gone"),
      "feature/afk-9",
    );

    expect(await rejection(removal)).toBeUndefined();
  });
});
