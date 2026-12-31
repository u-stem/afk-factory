import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";
import {
  branchOnOrigin,
  callsTo,
  commitToOrigin,
  envSeenBy,
  envWithoutGit,
  failing,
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
  testGitEnv,
  TIMEOUT_MS,
  trackedRefs,
  useScratch,
  workspace,
  worktreeAt,
  wrappedGitEnv,
} from "@/server/infrastructure/git/git-workspace.test-support";
import { createProcessRegistry } from "@/server/infrastructure/process/process-registry";

useScratch();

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
      empty: true,
    });
  });

  test.each<[string, () => void]>([
    [
      "a SHA-1 origin when the user's git makes SHA-256 repositories",
      () =>
        writeFileSync(
          join(home, ".gitconfig"),
          "[init]\n\tdefaultObjectFormat = sha256\n",
        ),
    ],
    [
      "a SHA-256 origin",
      () => {
        rmSync(origin, { recursive: true, force: true });
        gitOk([
          "init",
          "--quiet",
          "--bare",
          "--initial-branch=trunk",
          "--object-format=sha256",
          origin,
        ]);
      },
    ],
  ])("syncs %s", async (_case, prepare) => {
    prepare();
    const sha = commitToOrigin({ "README.md": "hello\n" });

    expect(await workspace().sync(FULL_NAME)).toEqual({
      ok: true,
      defaultBranch: "trunk",
      sha,
    });
  });

  test.each(["clone", "rev-parse", "init", "ls-remote", "fetch"])(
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

  test.each(["gc.auto=0", "maintenance.auto=false"])(
    "turns off automatic maintenance on every git call (%s)",
    async (setting) => {
      commitToOrigin({ "README.md": "hello\n" });

      await workspace({ env: wrappedGitEnv() }).sync(FULL_NAME);

      expect(
        new Set(recordedCalls().map((call) => call.args.includes(setting))),
      ).toEqual(new Set([true]));
    },
  );

  test("keeps git from reading the commit-graph on every git call", async () => {
    commitToOrigin({ "README.md": "hello\n" });

    await workspace({ env: wrappedGitEnv() }).sync(FULL_NAME);

    expect(
      new Set(
        recordedCalls().map((call) =>
          call.args.includes("core.commitGraph=false"),
        ),
      ),
    ).toEqual(new Set([true]));
  });

  test("keeps git from reading the graft file on every git call", async () => {
    commitToOrigin({ "README.md": "hello\n" });

    await workspace({ env: wrappedGitEnv() }).sync(FULL_NAME);

    expect(
      new Set(recordedCalls().map((call) => call.env.get("GIT_GRAFT_FILE"))),
    ).toEqual(new Set(["/dev/null"]));
  });

  test("keeps the scratch fetch from running automatic maintenance", async () => {
    commitToOrigin({ "README.md": "hello\n" });

    await workspace({ env: wrappedGitEnv() }).sync(FULL_NAME);

    expect(callsTo("fetch")[0]).toContain("--no-auto-maintenance");
  });

  test("keeps git from asking for a password", async () => {
    commitToOrigin({ "README.md": "hello\n" });

    await workspace({ env: wrappedGitEnv() }).sync(FULL_NAME);

    expect(
      new Set(
        recordedCalls().map((call) => call.env.get("GIT_TERMINAL_PROMPT")),
      ),
    ).toEqual(new Set(["0"]));
  });

  test.each([
    ["GH_TOKEN", "token"],
    ["GITHUB_TOKEN", "token"],
    ["GH_CONFIG_DIR", "/config/gh"],
    ["XDG_CONFIG_HOME", "/config"],
    ["GH_HOST", "github.com"],
  ])(
    "passes the gh login variable to git commands that reach origin (%s)",
    async (name, value) => {
      commitToOrigin({ "README.md": "hello\n" });
      const env = { ...wrappedGitEnv(), [name]: value };

      await workspace({ env }).sync(FULL_NAME);

      expect(envSeenBy("fetch", name)).toBe(value);
    },
  );

  test("keeps the gh login from git commands that stay local", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const env = { ...wrappedGitEnv(), GH_TOKEN: "token" };

    await workspace({ env }).sync(FULL_NAME);

    expect(envSeenBy("for-each-ref", "GH_TOKEN")).toBeUndefined();
  });

  test.each(["ANTHROPIC_API_KEY", "SSH_AUTH_SOCK"])(
    "does not pass other server variables to git (%s)",
    async (name) => {
      commitToOrigin({ "README.md": "hello\n" });
      const env = { ...wrappedGitEnv(), [name]: "secret" };

      await workspace({ env }).sync(FULL_NAME);

      expect(envSeenBy("fetch", name)).toBeUndefined();
    },
  );

  test("leaves the git config of the clone as it was", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    const clone = join(repos, "acme", "blog.git");
    const before = readFileSync(join(clone, "config"), "utf8");

    await git.sync(FULL_NAME);

    expect(readFileSync(join(clone, "config"), "utf8")).toBe(before);
  });

  test("tracks the branches of origin under refs/remotes/origin", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    gitOk([`--git-dir=${origin}`, "branch", "feature/x", sha]);

    await workspace().sync(FULL_NAME);

    expect(trackedRefs()).toEqual([
      `${sha} refs/remotes/origin/feature/x`,
      `${sha} refs/remotes/origin/trunk`,
    ]);
  });

  test("moves a tracked branch when origin moves it", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    const next = commitToOrigin({ "README.md": "hello again\n" });

    await git.sync(FULL_NAME);

    expect(trackedRefs()).toEqual([`${next} refs/remotes/origin/trunk`]);
  });

  test("drops a tracked branch that origin deleted", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    gitOk([`--git-dir=${origin}`, "branch", "feature/x", sha]);
    const git = workspace();
    await git.sync(FULL_NAME);
    gitOk([`--git-dir=${origin}`, "branch", "--delete", "feature/x"]);

    await git.sync(FULL_NAME);

    expect(trackedRefs()).toEqual([`${sha} refs/remotes/origin/trunk`]);
  });

  test("tracks a branch that origin made under the name of a deleted branch", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    gitOk([`--git-dir=${origin}`, "branch", "x", sha]);
    const git = workspace();
    await git.sync(FULL_NAME);
    gitOk([`--git-dir=${origin}`, "branch", "--delete", "x"]);
    gitOk([`--git-dir=${origin}`, "branch", "x/y", sha]);

    await git.sync(FULL_NAME);

    expect(trackedRefs()).toEqual([
      `${sha} refs/remotes/origin/trunk`,
      `${sha} refs/remotes/origin/x/y`,
    ]);
  });

  test("does not write a ref when nothing changed on origin", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace({ env: wrappedGitEnv() });
    await git.sync(FULL_NAME);
    const writesToClone = () =>
      callsTo("update-ref").filter((call) => call.includes("blog.git"));
    const writesAfterFirst = writesToClone().length;

    await git.sync(FULL_NAME);

    expect(writesToClone()).toHaveLength(writesAfterFirst);
  });

  test("does not copy the tags of origin into the clone", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    gitOk([`--git-dir=${origin}`, "tag", "v1", sha]);

    await git.sync(FULL_NAME);

    expect(
      gitOk([`--git-dir=${join(repos, "acme", "blog.git")}`, "tag"]).trim(),
    ).toBe("");
  });

  test("keeps a commit that only a tag of the clone reaches", async () => {
    // 利用者の設定で、fetch の後の自動の保守が、届かないオブジェクトをすぐに消す gc を動かすようにする。
    // 一時のリポジトリで保守が動くと、複製のタグからしか届かないコミットを、届かないものとして消す。
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    const clone = join(repos, "acme", "blog.git");
    const tree = gitOk([`--git-dir=${clone}`, "rev-parse", "HEAD^{tree}"]);
    const kept = gitOk([
      `--git-dir=${clone}`,
      "commit-tree",
      tree.trim(),
      "-p",
      "HEAD",
      "-m",
      "kept",
    ]).trim();
    gitOk([`--git-dir=${clone}`, "update-ref", "refs/tags/kept", kept]);
    writeFileSync(
      join(home, ".gitconfig"),
      [
        "[gc]",
        "\tauto = 1",
        "\tautoPackLimit = 1",
        "\tpruneExpire = now",
        "\tautoDetach = false",
        "[maintenance]",
        "\tstrategy = gc",
        "\tautoDetach = false",
        "[fetch]",
        "\tunpackLimit = 1",
        "",
      ].join("\n"),
    );
    commitToOrigin({ "README.md": "hello again\n" });

    await git.sync(FULL_NAME);

    expect(
      Bun.spawnSync(["git", `--git-dir=${clone}`, "cat-file", "-e", kept], {
        env: testGitEnv(),
      }).exitCode,
    ).toBe(0);
  });

  test("tells origin which commits the clone already has", async () => {
    const first = commitToOrigin({ "README.md": "hello\n" });
    const git = workspace({
      env: wrappedGitEnv(`export GIT_TRACE_PACKET="${folder}/packets"`),
    });
    await git.sync(FULL_NAME);
    commitToOrigin({ "README.md": "hello again\n" });
    rmSync(join(folder, "packets"));

    await git.sync(FULL_NAME);

    expect(readFileSync(join(folder, "packets"), "utf8")).toContain(
      `fetch> have ${first}`,
    );
  });

  // どれかのコマンドの、`n` 回目の呼び出しだけが失敗する、偽の git の本文。
  function failingNth(subcommand: string, n: number): string {
    return [
      `count=$(grep -c " ${subcommand} " "${folder}/calls")`,
      'for arg; do if [ "$arg" = ' +
        subcommand +
        ` ] && [ "$count" = ${n} ]; then`,
      "echo 'fake failure' >&2; exit 1",
      "fi; done",
    ].join("\n");
  }

  test.each([
    ["the refs of the clone", "for-each-ref", 1],
    ["the refs given to the fetch", "update-ref", 1],
    ["the refs of the fetch", "for-each-ref", 2],
    ["the refs written to the clone", "update-ref", 2],
  ] as const)(
    "reports the failure of reading or writing %s",
    async (_case, subcommand, n) => {
      commitToOrigin({ "README.md": "hello\n" });
      const git = workspace({ env: wrappedGitEnv(failingNth(subcommand, n)) });

      expect(await git.sync(FULL_NAME)).toEqual({
        ok: false,
        detail: `git ${subcommand} failed: fake failure`,
      });
    },
  );

  test("reports a temporary folder that cannot be made", async () => {
    // 一時フォルダの置き場(TMPDIR)を、テストの間だけ、ないフォルダに変えて戻す。
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    const original = process.env.TMPDIR;
    process.env.TMPDIR = join(folder, "missing");
    let result: Awaited<ReturnType<GitWorkspace["sync"]>>;
    try {
      result = await git.sync(FULL_NAME);
    } finally {
      if (original === undefined) Reflect.deleteProperty(process.env, "TMPDIR");
      else process.env.TMPDIR = original;
    }

    expect(result).toEqual({
      ok: false,
      detail: expect.stringContaining("could not create a temporary folder"),
    });
  });

  test("clones over a half-written clone left from before", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const partial = join(repos, "acme", "blog.git.partial");
    mkdirSync(partial, { recursive: true });
    writeFileSync(join(partial, "junk"), "junk\n");

    expect(await workspace().sync(FULL_NAME)).toEqual({
      ok: true,
      defaultBranch: "trunk",
      sha,
    });
  });

  test("leaves no clone behind when the clone is stopped", async () => {
    // 偽の git は、複製の先のフォルダを作ったところで止まる。
    const registry = createProcessRegistry();
    const body = [
      "for last; do :; done",
      'case " $* " in *" clone "*) mkdir -p "$last"; exec sleep 5;; esac',
    ].join("\n");
    const git = workspace({ env: wrappedGitEnv(body), registry });

    const pending = git.sync(FULL_NAME);
    registry.stopAll();
    await pending;

    expect(existsSync(join(repos, "acme", "blog.git"))).toBe(false);
  });

  test("reports a clone that cannot be moved into place", async () => {
    // 複製が終わった後に、置き場のフォルダを書けなくする。名前の変更は、そのフォルダへの書き込みが要る。
    commitToOrigin({ "README.md": "hello\n" });
    const owner = join(repos, "acme");
    const body = [
      'case " $* " in *" clone "*)',
      `  "${Bun.which("git")}" "$@" || exit $?`,
      `  chmod 555 "${owner}"`,
      "  exit 0;;",
      "esac",
    ].join("\n");
    const git = workspace({ env: wrappedGitEnv(body) });

    try {
      expect(await git.sync(FULL_NAME)).toEqual({
        ok: false,
        detail: expect.stringContaining("could not move the clone into place"),
      });
    } finally {
      chmodSync(owner, 0o755);
    }
  });

  test.each([
    "../blog",
    "acme/..",
    "acme/.",
    "acme",
    "acme/blog/extra",
    "acme/blog name",
  ])("reports a name that is not owner/name (%s)", async (fullName) => {
    expect(await workspace().sync(fullName)).toEqual({
      ok: false,
      detail: `invalid repository name: ${fullName}`,
    });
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

describe("sync of the maintenance settings of the clone", () => {
  const clone = () => join(repos, "acme", "blog.git");
  const configOf = (key: string, at = clone()) =>
    gitOk(["config", "--file", join(at, "config"), "--get-all", key]);
  const settings = [
    ["gc.auto", "0"],
    ["maintenance.auto", "false"],
  ];

  test.each(settings)(
    "writes %s into the config of a new clone",
    async (key, value) => {
      commitToOrigin({ "README.md": "hello\n" });

      await workspace().sync(FULL_NAME);

      expect(configOf(key)).toBe(`${value}\n`);
    },
  );

  test.each(settings)(
    "writes %s into the config of a clone made before",
    async (key, value) => {
      commitToOrigin({ "README.md": "hello\n" });
      const git = workspace();
      await git.sync(FULL_NAME);
      gitOk(["config", "--file", join(clone(), "config"), "--unset-all", key]);

      await git.sync(FULL_NAME);

      expect(configOf(key)).toBe(`${value}\n`);
    },
  );

  test.each(settings)(
    "puts back %s that a process rewrote",
    async (key, value) => {
      commitToOrigin({ "README.md": "hello\n" });
      const git = workspace();
      await git.sync(FULL_NAME);
      const file = join(clone(), "config");
      gitOk(["config", "--file", file, "--replace-all", key, "1"]);
      gitOk(["config", "--file", file, "--add", key, "1"]);

      await git.sync(FULL_NAME);

      expect(configOf(key)).toBe(`${value}\n`);
    },
  );

  test.each(settings)(
    "lets the git in a worktree read %s from the clone",
    async (key, value) => {
      const sha = commitToOrigin({ "README.md": "hello\n" });
      const path = await worktreeAt(sha);

      expect(gitOk(["config", "--local", "--get", key], path)).toBe(
        `${value}\n`,
      );
    },
  );

  test("fails the sync when the settings cannot be written", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    gitOk(["config", "--file", join(clone(), "config"), "gc.auto", "1"]);
    // 設定の書き込みは、複製のフォルダに錠のファイルを作るので、フォルダを書けなくする。
    chmodSync(clone(), 0o555);

    try {
      expect(await git.sync(FULL_NAME)).toEqual({
        ok: false,
        detail: expect.stringContaining(
          "could not turn off automatic maintenance in the clone",
        ),
      });
    } finally {
      chmodSync(clone(), 0o755);
    }
  });

  test("does not write through a config that is a symlink", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    const outside = join(repos, "outside.gitconfig");
    writeFileSync(outside, "[user]\n\tname = someone\n");
    const file = join(clone(), "config");
    rmSync(file);
    symlinkSync(outside, file);

    expect(await git.sync(FULL_NAME)).toEqual({
      ok: false,
      detail: expect.stringContaining("is not a regular file"),
    });
    expect(readFileSync(outside, "utf8")).toBe("[user]\n\tname = someone\n");
  });

  test("fails the sync when the config of the clone is gone", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    rmSync(join(clone(), "config"));

    expect(await git.sync(FULL_NAME)).toEqual({
      ok: false,
      detail: expect.stringContaining("is not a regular file"),
    });
  });

  test("does not write the settings that are already in place", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    // 書けば、錠のファイルを作れずに失敗する。成功すれば、書かなかったことになる。
    chmodSync(clone(), 0o555);

    try {
      expect(await git.sync(FULL_NAME)).toEqual({
        ok: true,
        defaultBranch: "trunk",
        sha: expect.any(String),
      });
    } finally {
      chmodSync(clone(), 0o755);
    }
  });

  test("writes the settings once the lock of the config is released", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    gitOk(["config", "--file", join(clone(), "config"), "gc.auto", "1"]);
    // ほかのプロセスが設定を書いている最中の錠を置き、少し後に放す。
    const lock = join(clone(), "config.lock");
    writeFileSync(lock, "");
    const released = Bun.sleep(150).then(() => rmSync(lock));

    const result = await git.sync(FULL_NAME);
    await released;

    expect(result.ok).toBe(true);
    expect(configOf("gc.auto")).toBe("0\n");
  });

  test("fails the sync when the lock of the config stays", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    gitOk(["config", "--file", join(clone(), "config"), "gc.auto", "1"]);
    writeFileSync(join(clone(), "config.lock"), "");

    expect(await git.sync(FULL_NAME)).toEqual({
      ok: false,
      detail: expect.stringContaining("could not lock config file"),
    });
    // git も1回ごとに錠を待つので、既定の上限より長くする。
  }, 20_000);

  test("does not fetch when the settings cannot be written", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    gitOk(["config", "--file", join(clone(), "config"), "gc.auto", "1"]);
    const before = trackedRefs();
    commitToOrigin({ "README.md": "hello again\n" });
    chmodSync(clone(), 0o555);

    try {
      await git.sync(FULL_NAME);
    } finally {
      chmodSync(clone(), 0o755);
    }

    expect(trackedRefs()).toEqual(before);
  });
});

describe("branchTaken", () => {
  test("reports a branch that exists on origin", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    gitOk([`--git-dir=${origin}`, "branch", "feature/afk-1", sha]);
    await synced();

    expect(await workspace().branchTaken(FULL_NAME, "feature/afk-1")).toBe(
      true,
    );
  });

  test("reports a local branch of the clone", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await oldWorktreeAt(sha, "feature/afk-2");

    expect(await workspace().branchTaken(FULL_NAME, "feature/afk-2")).toBe(
      true,
    );
  });

  test("reports a free branch name", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();

    expect(await workspace().branchTaken(FULL_NAME, "feature/afk-3")).toBe(
      false,
    );
  });

  test("does not mistake a longer name for the same branch", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    gitOk([`--git-dir=${origin}`, "branch", "feature/afk-10", sha]);
    await synced();

    expect(await workspace().branchTaken(FULL_NAME, "feature/afk-1")).toBe(
      false,
    );
  });

  test("reports a name that has branches under it", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    gitOk([`--git-dir=${origin}`, "branch", "feature/afk-4/x", sha]);
    await synced();

    expect(await workspace().branchTaken(FULL_NAME, "feature/afk-4")).toBe(
      true,
    );
  });

  test("forgets a branch that origin deleted", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    gitOk([`--git-dir=${origin}`, "branch", "feature/afk-5", sha]);
    await git.sync(FULL_NAME);
    gitOk([`--git-dir=${origin}`, "branch", "--delete", "feature/afk-5"]);
    await git.sync(FULL_NAME);

    expect(await git.branchTaken(FULL_NAME, "feature/afk-5")).toBe(false);
  });

  test("throws for a name that is not owner/name", async () => {
    const taken = workspace().branchTaken("../blog", "feature/afk-1");

    expect(await rejection(taken)).toEqual(
      new Error("invalid repository name: ../blog"),
    );
  });

  test("throws when git cannot start", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();

    const taken = workspace({ env: envWithoutGit() }).branchTaken(
      FULL_NAME,
      "feature/afk-1",
    );

    expect(await rejection(taken)).toEqual(
      new Error("git for-each-ref could not run or did not finish"),
    );
  });
});

describe("sync of a branch", () => {
  test("returns the head of the branch on origin", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    const second = commitToOrigin({ "a.txt": "a\n" });
    branchOnOrigin("feature/afk-1", second);

    expect(await workspace().sync(FULL_NAME, "feature/afk-1")).toMatchObject({
      branchHead: second,
    });
  });

  test("returns the head that origin has now, not the one of the last sync", async () => {
    const first = commitToOrigin({ "README.md": "hello\n" });
    branchOnOrigin("feature/afk-1", first);
    await synced();
    const second = commitToOrigin({ "a.txt": "a\n" });
    branchOnOrigin("feature/afk-1", second);

    expect(await workspace().sync(FULL_NAME, "feature/afk-1")).toMatchObject({
      branchHead: second,
    });
  });

  test("returns no head for a branch that origin does not have", async () => {
    commitToOrigin({ "README.md": "hello\n" });

    expect(await workspace().sync(FULL_NAME, "feature/afk-1")).toEqual({
      ok: true,
      defaultBranch: "trunk",
      sha: expect.any(String),
    });
  });

  test("returns no head for a branch that origin deleted since the last sync", async () => {
    const first = commitToOrigin({ "README.md": "hello\n" });
    branchOnOrigin("feature/afk-1", first);
    await synced();
    gitOk([
      `--git-dir=${origin}`,
      "update-ref",
      "-d",
      "refs/heads/feature/afk-1",
    ]);

    expect(await workspace().sync(FULL_NAME, "feature/afk-1")).toEqual({
      ok: true,
      defaultBranch: "trunk",
      sha: expect.any(String),
    });
  });

  test("does not return a head when no branch is asked for", async () => {
    const first = commitToOrigin({ "README.md": "hello\n" });
    branchOnOrigin("feature/afk-1", first);

    expect(await workspace().sync(FULL_NAME)).toEqual({
      ok: true,
      defaultBranch: "trunk",
      sha: first,
    });
  });

  describe("when a process wrote the remote-tracking ref of the clone", () => {
    // 複製の追跡の参照を、origin のブランチの子孫で、複製にだけあるコミットへ動かしてから、`sync` する。
    // 動かした後に、`sync` が複製の参照を直す前に書かれた場合と同じにするため、複製への `update-ref` は何もしない偽の git を使う。
    async function syncWithPlantedRef() {
      const real = commitToOrigin({ "README.md": "hello\n" });
      branchOnOrigin("feature/afk-1", real);
      await synced();
      const clone = join(repos, "acme", "blog.git");
      const tree = gitOk([
        `--git-dir=${clone}`,
        "rev-parse",
        `${real}^{tree}`,
      ]).trim();
      const planted = gitOk([
        `--git-dir=${clone}`,
        "commit-tree",
        tree,
        "-p",
        real,
        "-m",
        "unpushed",
      ]).trim();
      gitOk([
        `--git-dir=${clone}`,
        "update-ref",
        "refs/remotes/origin/feature/afk-1",
        planted,
      ]);
      const body = `case "$*" in *"--git-dir=${clone} "*update-ref*) exit 0;; esac`;
      const git = workspace({ env: wrappedGitEnv(body) });
      return {
        real,
        planted,
        result: await git.sync(FULL_NAME, "feature/afk-1"),
      };
    }

    test("keeps the planted ref in the clone, so that the ref cannot be trusted", async () => {
      const { planted } = await syncWithPlantedRef();

      expect(trackedRefs()).toContain(
        `${planted} refs/remotes/origin/feature/afk-1`,
      );
    });

    test("returns the head on origin, not the commit that the ref points at", async () => {
      const { real, result } = await syncWithPlantedRef();

      expect(result).toMatchObject({ branchHead: real });
    });
  });
});

describe("sync with a clone config the agent planted", () => {
  const clone = () => join(repos, "acme", "blog.git");
  const setConfig = (key: string, value: string) => {
    gitOk([`--git-dir=${clone()}`, "config", key, value]);
  };
  const realUrl = () => pathToFileURL(origin).href;

  // 別の中身を持つ、偽の origin を作り、その URL を返す。
  function decoyOrigin(): string {
    const decoy = join(folder, "decoy.git");
    const work = join(folder, "decoy-work");
    mkdirSync(work);
    writeFileSync(join(work, "README.md"), "decoy\n");
    gitOk(["init", "--quiet", "--bare", "--initial-branch=trunk", decoy]);
    const at = [`--git-dir=${decoy}`, `--work-tree=${work}`];
    gitOk([...at, "add", "--all"]);
    gitOk([...at, "commit", "--quiet", "--message", "decoy"]);
    return pathToFileURL(decoy).href;
  }

  // 複製を作ってから設定を仕込み、origin を1つ進めて、もう一度 sync する。進めた SHA と結果を返す。
  async function syncAfterPlanting(plant: () => void) {
    commitToOrigin({ "README.md": "hello\n" });
    const git = workspace();
    await git.sync(FULL_NAME);
    plant();
    const next = commitToOrigin({ "README.md": "hello again\n" });
    return { next, result: await git.sync(FULL_NAME) };
  }

  test.each<[string, () => void]>([
    ["remote.origin.url", () => setConfig("remote.origin.url", decoyOrigin())],
    [
      "url.<x>.insteadOf",
      () => setConfig(`url.${decoyOrigin()}.insteadOf`, realUrl()),
    ],
    [
      "include.path",
      () => {
        const included = join(folder, "included.config");
        writeFileSync(
          included,
          `[url "${decoyOrigin()}"]\n\tinsteadOf = ${realUrl()}\n`,
        );
        setConfig("include.path", included);
      },
    ],
  ])("syncs from the real origin (%s)", async (_case, plant) => {
    const { next, result } = await syncAfterPlanting(plant);

    expect(result).toEqual({ ok: true, defaultBranch: "trunk", sha: next });
  });

  test.each<[string, () => void]>([
    [
      "ext transport named by insteadOf",
      () => {
        setConfig("protocol.ext.allow", "always");
        setConfig(`url.ext::touch ${join(folder, "ran")}.insteadOf`, realUrl());
      },
    ],
    // この行は、単独では失敗しえない見張り。`file://` の origin は認証を求めないので、複製の設定を読む作りでも通る。
    // 認証を求める origin でテストするようになれば、そのまま効く。
    [
      "core.askPass",
      () => {
        const asker = join(folder, "asker");
        writeFileSync(asker, `#!/bin/sh\ntouch "${folder}/ran"\n`, {
          mode: 0o755,
        });
        setConfig("core.askPass", asker);
      },
    ],
  ])("runs no code that the clone config names (%s)", async (_case, plant) => {
    await syncAfterPlanting(plant);

    expect(existsSync(join(folder, "ran"))).toBe(false);
  });

  test("refuses a clone that borrows the objects of another repository", async () => {
    const { result } = await syncAfterPlanting(() => {
      const other = join(folder, "other.git");
      gitOk(["init", "--quiet", "--bare", other]);
      writeFileSync(
        join(clone(), "objects", "info", "alternates"),
        `${join(other, "objects")}\n`,
      );
    });

    expect(result).toEqual({
      ok: false,
      detail:
        "the clone borrows objects from another repository (objects/info/alternates)",
    });
  });

  test("refuses a clone whose alternates is a dangling symlink", async () => {
    const { result } = await syncAfterPlanting(() =>
      symlinkSync(
        join(folder, "missing"),
        join(clone(), "objects", "info", "alternates"),
      ),
    );

    expect(result).toEqual({
      ok: false,
      detail:
        "the clone borrows objects from another repository (objects/info/alternates)",
    });
  });

  test("keeps the real commits in the clone", async () => {
    const { next } = await syncAfterPlanting(() =>
      setConfig("remote.origin.url", decoyOrigin()),
    );

    expect(await workspace().readFile(FULL_NAME, next, "README.md")).toBe(
      "hello again\n",
    );
  });
});
