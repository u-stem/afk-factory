import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import type {
  PullRequestHost,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";
import { createGhPullRequests } from "@/server/infrastructure/gh/gh-pull-requests";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";
import {
  runTestGit,
  testGitEnv,
  useSnapshots,
} from "@/server/infrastructure/git/test-git.test-support";
import { usePrivateTemp } from "@/server/infrastructure/private-temp";
import {
  createProcessRegistry,
  type ProcessRegistry,
} from "@/server/infrastructure/process/process-registry";

// テストの上限。gh と git はすぐ終わるが、負荷の高い CI でも間に合う長さにする。
const TIMEOUT_MS = 10_000;

const FULL_NAME = "acme/blog";
const BRANCH = "feature/afk-1";
const PR_URL = "https://github.com/acme/blog/pull/42";

let folder: string;
let home: string;
let origin: string;
let work: string;
let repos: string;

const snapshots = useSnapshots<true>();

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "gh-pull-requests-"));
  home = join(folder, "home");
  origin = join(folder, "origin.git");
  work = join(folder, "work");
  repos = join(folder, "repos");
  mkdirSync(home);
  // ファクトリーが決める複製の場所(`<repos>/acme/blog.git`)から、`work` の git のフォルダを指す。
  mkdirSync(join(repos, "acme"), { recursive: true });
  symlinkSync(join(work, ".git"), join(repos, "acme", "blog.git"));
  if (snapshots.restore("sha1", folder, ["work/.git/config"])) return;
  createRepositories("sha1");
  snapshots.take("sha1", folder, ["origin.git", "work"], true);
});

// 送り先の origin と、`BRANCH` に1つのコミットのある複製を、`objectFormat` のオブジェクトの形式で作る。
function createRepositories(objectFormat: "sha1" | "sha256"): void {
  rmSync(origin, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work);
  const format = `--object-format=${objectFormat}`;
  gitOk([
    "init",
    "--quiet",
    "--bare",
    "--initial-branch=trunk",
    format,
    origin,
  ]);
  gitOk(["init", "--quiet", "--initial-branch=trunk", format], work);
  gitOk(["remote", "add", "origin", origin], work);
  writeFileSync(join(work, "README.md"), "hello\n");
  gitOk(["add", "--all"], work);
  gitOk(["commit", "--quiet", "--message", "first"], work);
  gitOk(["checkout", "--quiet", "-b", BRANCH], work);
}

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

// テストのリポジトリの準備と確かめのために git を動かし、標準出力を返す。失敗したら、テストを止める。
function gitOk(args: readonly string[], cwd = folder): string {
  return runTestGit(args, { cwd, env: testGitEnv(home) });
}

// ファクトリーに渡す、サーバーの環境。HOME を一時フォルダにして、利用者の git と gh の設定を読ませない。
function serverEnv(): Record<string, string> {
  return { PATH: process.env.PATH ?? "", HOME: home };
}

// 本物の git の前に置く、偽の git。呼ばれた引数と環境を `git-env` に記録し、`body` を実行してから、本物の git に渡す。
function wrappedGitEnv(body = ""): Record<string, string> {
  const bin = join(folder, "bin");
  mkdirSync(bin, { recursive: true });
  placeFakeCommand(
    join(bin, "git"),
    [
      `{ printf 'ARGS %s\\n' "$*"; env; } >> "${folder}/git-env"`,
      body,
      `exec "${Bun.which("git")}" "$@"`,
    ].join("\n"),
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

// 一時フォルダに、本文を実行する偽の gh を置き、そのパスを返す。
// 実物の gh とネットワークには出ない。CI に gh の認証がないため。
// 本文では、`$ACTION` で `pr` の次のコマンド(`create`、`list`、`view`)が分かる。
// 呼ばれた引数を `args` に、環境を `gh-env` に、`--body-file` の中身を `body` に、そのパスを `body-path` に書く。
// `--body-file -` なら、標準入力を `body` に書く。
function fakeGh(body: string): string {
  return placeFakeCommand(
    join(folder, "gh"),
    [
      `printf '%s\\n' "$@" > "${folder}/args"`,
      `env > "${folder}/gh-env"`,
      `pwd -P > "${folder}/cwd"`,
      'ACTION="$2"',
      "while [ $# -gt 0 ]; do",
      '  if [ "$1" = --body-file ]; then',
      '    if [ "$2" = - ]; then',
      `      cat > "${folder}/body"`,
      "    else",
      `      cp "$2" "${folder}/body"`,
      "    fi",
      `    printf '%s' "$2" > "${folder}/body-path"`,
      "  fi",
      "  shift",
      "done",
      body,
    ].join("\n"),
  );
}

function host(
  options: {
    command?: string;
    env?: Record<string, string>;
    timeoutMs?: number;
    pushUrl?: (fullName: string) => string;
    log?: (message: string) => void;
    registry?: ProcessRegistry;
    retryDelaysMs?: readonly number[];
    attachTimeoutMs?: number;
    onUnread?: (failure: string) => void;
  } = {},
): PullRequestHost {
  return createGhPullRequests({
    command: options.command ?? fakeGh(`echo "${PR_URL}"`),
    env: options.env ?? serverEnv(),
    timeoutMs: options.timeoutMs ?? TIMEOUT_MS,
    reposDir: repos,
    pushUrl: options.pushUrl ?? (() => origin),
    // 本物の待ちは、テストを遅くするだけなので、待たずに2回まで試し直す。
    retryDelaysMs: options.retryDelaysMs ?? [0, 0],
    ...(options.attachTimeoutMs === undefined
      ? {}
      : { attachTimeoutMs: options.attachTimeoutMs }),
    ...(options.log === undefined ? {} : { log: options.log }),
    ...(options.registry === undefined ? {} : { registry: options.registry }),
    onUnread: options.onUnread,
  });
}

// `work` の `BRANCH` の今の先頭のコミットを、`acme/blog` に送る。テストの送り先は、一時フォルダの origin。
function pushInput(overrides: { fullName?: string; sha?: string } = {}) {
  return {
    fullName: FULL_NAME,
    branch: BRANCH,
    ...overrides,
    sha: overrides.sha ?? gitOk(["rev-parse", BRANCH], work).trim(),
  };
}

// ファクトリーが push した、ブランチの先頭のコミット。
const HEAD_SHA = "d".repeat(40);
const OTHER_SHA = "e".repeat(40);

const INPUT = {
  fullName: FULL_NAME,
  head: BRANCH,
  sha: HEAD_SHA,
  base: "trunk",
  title: "Add search",
  body: "Body",
};

// `gh pr list --json number,url,isCrossRepository,headRefOid` の1件。省いた値は、同じリポジトリの、先頭が `HEAD_SHA` の PR。
function listed(
  number: number,
  url: string,
  overrides: { isCrossRepository?: boolean; headRefOid?: string } = {},
) {
  return {
    number,
    url,
    isCrossRepository: false,
    headRefOid: HEAD_SHA,
    ...overrides,
  };
}

// 一覧を JSON で出す、偽の gh の本文の1行。
function echoListed(entries: readonly ReturnType<typeof listed>[]): string {
  return `echo '${JSON.stringify(entries)}'`;
}

function recorded(name: string): string {
  return readFileSync(join(folder, name), "utf8");
}

// `env` の出力から、変数の値を読む。なければ undefined。
function envValue(name: string, file = "gh-env"): string | undefined {
  const line = recorded(file)
    .split("\n")
    .find((entry) => entry.startsWith(`${name}=`));
  return line?.slice(name.length + 1);
}

describe("push", () => {
  test("creates the branch on the repository", async () => {
    await host().push(pushInput());

    expect(gitOk([`--git-dir=${origin}`, "rev-parse", BRANCH]).trim()).toBe(
      gitOk(["rev-parse", "HEAD"], work).trim(),
    );
  });

  test("reports success without a detail", async () => {
    expect(await host().push(pushInput())).toEqual({ ok: true, detail: "" });
  });

  test("reports the failure when git rejects the push", async () => {
    rmSync(origin, { recursive: true, force: true });

    expect(await host().push(pushInput())).toEqual({
      ok: false,
      detail: expect.stringContaining("git push failed:"),
    });
  });

  // 切った push は、GitHub の側では通っていることがある。全体の時間の上限だけで諦める。
  test("puts no stall limit on the push", async () => {
    await host({ env: wrappedGitEnv() }).push(pushInput());

    expect(
      recorded("git-env")
        .split("\n")
        .filter((line) => line.startsWith("ARGS ") && line.includes(" push ")),
    ).toEqual([expect.not.stringContaining("http.lowSpeed")]);
  });

  test("puts the reason git printed in the detail", async () => {
    await host().push(pushInput());
    gitOk(["commit", "--quiet", "--amend", "--message", "rewritten"], work);

    expect((await host().push(pushInput())).detail).toMatch(
      /^git push failed: [\s\S]*\[rejected\][\s\S]*failed to push some refs/,
    );
  });

  test("reports git that cannot start", async () => {
    const empty = join(folder, "empty-bin");
    mkdirSync(empty);

    expect(
      await host({ env: { PATH: empty, HOME: home } }).push(pushInput()),
    ).toEqual({
      ok: false,
      detail: "git rev-parse could not run or did not finish",
    });
  });

  test("reports a clone that does not exist", async () => {
    expect(await host().push(pushInput({ fullName: "acme/other" }))).toEqual({
      ok: false,
      detail: expect.stringContaining(
        "git rev-parse failed: fatal: not a git repository",
      ),
    });
  });

  // 衝突の解消の実行が push するのは、きれいなマージのコミットだけである。
  // ファクトリーが自動のマージで作ったコミットと、エージェントのコミットは、origin に届かない。
  describe("the merge commit of a conflict resolution", () => {
    // 複製(`work` の `.git`)に、衝突する2つの側と、その解消を作り、origin に2つの側を送る。
    async function resolved() {
      writeFileSync(
        join(home, ".gitconfig"),
        "[user]\n\tname = Reviewer\n\temail = reviewer@example.com\n",
      );
      gitOk(["checkout", "--quiet", "trunk"], work);
      writeFileSync(join(work, "a.txt"), "1\n2\n3\n");
      gitOk(["add", "--all"], work);
      gitOk(["commit", "--quiet", "--message", "base"], work);
      gitOk(["checkout", "--quiet", "-B", BRANCH], work);
      writeFileSync(join(work, "a.txt"), "1\nL\n3\n");
      gitOk(["commit", "--quiet", "--all", "--message", "head"], work);
      const head = gitOk(["rev-parse", "HEAD"], work).trim();
      gitOk(["checkout", "--quiet", "trunk"], work);
      writeFileSync(join(work, "a.txt"), "1\nR\n3\n");
      gitOk(["commit", "--quiet", "--all", "--message", "target"], work);
      const target = gitOk(["rev-parse", "HEAD"], work).trim();
      gitOk(["push", "--quiet", origin, "trunk", BRANCH], work);
      const git = createGitWorkspace({
        reposDir: repos,
        env: serverEnv(),
        timeoutMs: TIMEOUT_MS,
      });
      const merged = await git.mergeForResolution(FULL_NAME, head, target);
      if (merged.kind !== "conflicts") throw new Error("expected a conflict");
      // エージェントが、衝突を解消するコミットを、マージのコミットの上に足す。
      const blob = Bun.spawnSync(
        [
          "git",
          `--git-dir=${join(work, ".git")}`,
          "hash-object",
          "-w",
          "--stdin",
        ],
        {
          stdin: new TextEncoder().encode("1\nL and R\n3\n"),
          env: testGitEnv(home),
        },
      )
        .stdout.toString()
        .trim();
      const tree = Bun.spawnSync(
        ["git", `--git-dir=${join(work, ".git")}`, "mktree"],
        {
          stdin: new TextEncoder().encode(`100644 blob ${blob}\ta.txt\n`),
          env: testGitEnv(home),
        },
      )
        .stdout.toString()
        .trim();
      const fix = gitOk(
        ["commit-tree", tree, "-p", merged.mergeCommit, "-m", "fix: resolve"],
        work,
      ).trim();
      const sealed = await git.sealMerge(FULL_NAME, {
        head: fix,
        previousHead: head,
        target,
        defaultBranch: "trunk",
        branch: BRANCH,
        signature: "By: A",
        author: { name: "Reviewer", email: "reviewer@example.com" },
        at: new Date("2026-12-10T09:30:00.000Z"),
      });
      return { head, target, merged: merged.mergeCommit, fix, sealed };
    }

    // origin にオブジェクトがあるか。
    function originHas(sha: string): boolean {
      return (
        Bun.spawnSync(["git", `--git-dir=${origin}`, "cat-file", "-e", sha], {
          env: testGitEnv(home),
        }).exitCode === 0
      );
    }

    test("moves the branch of the repository to the merge commit", async () => {
      const { sealed } = await resolved();

      await host().push({ fullName: FULL_NAME, branch: BRANCH, sha: sealed });

      expect(gitOk([`--git-dir=${origin}`, "rev-parse", BRANCH]).trim()).toBe(
        sealed,
      );
    });

    test("sends the merge commit as a fast forward from the head of the pull request", async () => {
      const { sealed, head } = await resolved();

      const result = await host().push({
        fullName: FULL_NAME,
        branch: BRANCH,
        sha: sealed,
      });

      expect([
        result.ok,
        Bun.spawnSync(
          [
            "git",
            `--git-dir=${origin}`,
            "merge-base",
            "--is-ancestor",
            head,
            sealed,
          ],
          { env: testGitEnv(home) },
        ).exitCode,
      ]).toEqual([true, 0]);
    });

    test.each([
      ["the commit that the factory merged first", "merged"],
      ["the commit of the agent", "fix"],
    ] as const)("never sends %s", async (_case, which) => {
      const pushed = await resolved();

      await host().push({
        fullName: FULL_NAME,
        branch: BRANCH,
        sha: pushed.sealed,
      });

      expect(originHas(pushed[which])).toBe(false);
    });

    test("sends the files of the resolution, from the tree of the commit of the agent", async () => {
      const { sealed } = await resolved();

      await host().push({ fullName: FULL_NAME, branch: BRANCH, sha: sealed });

      expect(gitOk([`--git-dir=${origin}`, "show", `${sealed}:a.txt`])).toBe(
        "1\nL and R\n3\n",
      );
    });

    test("takes the same commit again as nothing to do", async () => {
      const { sealed } = await resolved();
      await host().push({ fullName: FULL_NAME, branch: BRANCH, sha: sealed });

      expect(
        await host().push({ fullName: FULL_NAME, branch: BRANCH, sha: sealed }),
      ).toEqual({ ok: true, detail: "" });
    });

    test("refuses the commit when the branch of the repository moved on", async () => {
      const { sealed, head } = await resolved();
      gitOk(["checkout", "--quiet", BRANCH], work);
      writeFileSync(join(work, "other.txt"), "a person pushed\n");
      gitOk(["add", "--all"], work);
      gitOk(["commit", "--quiet", "--message", "person"], work);
      gitOk(["push", "--quiet", origin, BRANCH], work);

      const result = await host().push({
        fullName: FULL_NAME,
        branch: BRANCH,
        sha: sealed,
      });

      expect([
        result.ok,
        gitOk([`--git-dir=${origin}`, "merge-base", head, BRANCH]).trim(),
      ]).toEqual([false, head]);
    });
  });

  // エージェントは、worktree の `commondir` を、別のリポジトリに書き換えられる。
  describe("with a worktree whose commondir the agent rewrote", () => {
    let linked: string;
    let elsewhere: string;

    beforeEach(() => {
      linked = join(folder, "linked");
      elsewhere = join(folder, "elsewhere.git");
      gitOk(["worktree", "add", "--quiet", "-b", "side", linked], work);
      gitOk(["init", "--quiet", "--bare", elsewhere]);
      writeFileSync(
        join(work, ".git", "worktrees", "linked", "commondir"),
        `${elsewhere}\n`,
      );
    });

    // 作業のフォルダの git に尋ねると、複製の場所が書き換えられている。この試験が、下の試験の前提である。
    test("moves the common dir that a git in the worktree reports", () => {
      expect(
        realpathSync(
          gitOk(
            ["rev-parse", "--path-format=absolute", "--git-common-dir"],
            linked,
          ).trim(),
        ),
      ).toBe(realpathSync(elsewhere));
    });

    test("still pushes the objects of the clone of the repository", async () => {
      expect(await host().push(pushInput())).toEqual({ ok: true, detail: "" });
    });
  });

  test.each<[string, () => void]>([
    [
      "moved",
      () => {
        writeFileSync(join(work, "later.txt"), "later\n");
        gitOk(["add", "--all"], work);
        gitOk(["commit", "--quiet", "--message", "later"], work);
      },
    ],
    [
      "deleted",
      () => {
        gitOk(["checkout", "--quiet", "trunk"], work);
        gitOk(["branch", "--quiet", "--delete", "--force", BRANCH], work);
      },
    ],
  ])(
    "pushes the given commit, not the local branch (%s)",
    async (_case, change) => {
      writeFileSync(join(work, "verified.txt"), "verified\n");
      gitOk(["add", "--all"], work);
      gitOk(["commit", "--quiet", "--message", "verified"], work);
      const verified = gitOk(["rev-parse", BRANCH], work).trim();
      change();

      await host().push(pushInput({ sha: verified }));

      expect(gitOk([`--git-dir=${origin}`, "rev-parse", BRANCH]).trim()).toBe(
        verified,
      );
    },
  );

  test.each<[string, () => void]>([
    [
      "a SHA-1 clone when the user's git makes SHA-256 repositories",
      () =>
        writeFileSync(
          join(home, ".gitconfig"),
          "[init]\n\tdefaultObjectFormat = sha256\n",
        ),
    ],
    ["a SHA-256 clone", () => createRepositories("sha256")],
  ])("pushes from %s", async (_case, prepare) => {
    prepare();

    expect(await host().push(pushInput())).toEqual({ ok: true, detail: "" });
  });

  test("reports a failure to make the empty repository it pushes from", async () => {
    expect(
      await host({ env: wrappedGitEnv(failing("init")) }).push(pushInput()),
    ).toEqual({ ok: false, detail: "git init failed: fake failure" });
  });

  test("refuses a name that is not owner/name", async () => {
    expect(
      await host({ env: wrappedGitEnv() }).push(
        pushInput({ fullName: "acme/../other" }),
      ),
    ).toEqual({ ok: false, detail: "invalid repository name: acme/../other" });
  });

  test.each<[string, (alternates: string) => void]>([
    [
      "a file",
      (alternates) =>
        writeFileSync(alternates, `${join(folder, "other.git", "objects")}\n`),
    ],
    [
      "a dangling symlink",
      (alternates) => symlinkSync(join(folder, "missing"), alternates),
    ],
  ])(
    "refuses a clone that borrows objects (alternates is %s)",
    async (_case, plant) => {
      plant(join(work, ".git", "objects", "info", "alternates"));

      expect(await host().push(pushInput())).toEqual({
        ok: false,
        detail:
          "the clone borrows objects from another repository (objects/info/alternates)",
      });
    },
  );

  test("pushes nothing from a clone that borrows objects", async () => {
    symlinkSync(
      join(folder, "missing"),
      join(work, ".git", "objects", "info", "alternates"),
    );

    await host().push(pushInput());

    expect(gitOk([`--git-dir=${origin}`, "branch", "--list", BRANCH])).toBe("");
  });

  test("pushes only the given commit, without hooks, to the repository URL", async () => {
    const sha = gitOk(["rev-parse", BRANCH], work).trim();

    await host({ env: wrappedGitEnv() }).push(pushInput());

    expect(recorded("git-env")).toContain(
      ` -c credential.helper= -c credential.helper=!gh auth git-credential push --quiet --no-verify --no-recurse-submodules -- ${origin} ${sha}:refs/heads/${BRANCH}\n`,
    );
  });

  test.each(["rev-parse", "init", "push"])(
    "keeps the hooks and the fsmonitor of the repository out of git %s",
    async (subcommand) => {
      await host({ env: wrappedGitEnv() }).push(pushInput());

      expect(
        recorded("git-env")
          .split("\n")
          .find(
            (line) =>
              line.startsWith("ARGS ") && line.includes(` ${subcommand} `),
          ),
      ).toStartWith(
        "ARGS -c core.hooksPath=/dev/null -c core.fsmonitor=false ",
      );
    },
  );

  test("pushes to GitHub by default", async () => {
    // 本物の GitHub に出ないよう、偽の git は push の引数を記録して失敗する。
    const env = wrappedGitEnv(failing("push"));
    const github = createGhPullRequests({
      command: fakeGh(""),
      env,
      timeoutMs: TIMEOUT_MS,
      reposDir: repos,
    });

    await github.push(pushInput());

    expect(recorded("git-env")).toContain(
      " -- https://github.com/acme/blog.git ",
    );
  });

  test("leaves no empty repository behind", async () => {
    await host({ env: wrappedGitEnv() }).push(pushInput());

    // 一時フォルダには、並行して動くほかの push のリポジトリもあるので、この push が使ったものだけを確かめる。
    const used =
      /^ARGS .*--git-dir=(\S+) .* push /m.exec(recorded("git-env"))?.[1] ?? "";
    expect([
      used.startsWith(join(tmpdir(), "afk-push-")),
      existsSync(used),
    ]).toEqual([true, false]);
  });

  test.each([
    ["hooks folder of the clone", "clone-hooks"],
    ["core.hooksPath of the clone", "clone-config"],
    ["core.hooksPath of the user", "user-config"],
  ])("does not run a pre-push hook (%s)", async (_case, where) => {
    const hooks =
      where === "clone-hooks"
        ? join(work, ".git", "hooks")
        : join(folder, "planted-hooks");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(
      join(hooks, "pre-push"),
      `#!/bin/sh\ntouch "${folder}/hook-ran"\n`,
      { mode: 0o755 },
    );
    if (where === "clone-config")
      gitOk(["config", "core.hooksPath", hooks], work);
    if (where === "user-config")
      writeFileSync(
        join(home, ".gitconfig"),
        `[core]\n\thooksPath = ${hooks}\n`,
      );

    const result = await host().push(pushInput());

    expect([result.ok, existsSync(join(folder, "hook-ran"))]).toEqual([
      true,
      false,
    ]);
  });

  test.each(["insteadOf", "pushInsteadOf"])(
    "pushes to the repository even when the clone rewrites its URL (%s)",
    async (key) => {
      const elsewhere = join(folder, "elsewhere.git");
      gitOk(["init", "--quiet", "--bare", elsewhere]);
      gitOk(["config", `url.${elsewhere}.${key}`, origin], work);

      await host().push(pushInput());

      expect(
        gitOk([`--git-dir=${origin}`, "branch", "--list", BRANCH]).trim(),
      ).toBe(BRANCH);
    },
  );

  test("keeps git from asking for a password", async () => {
    await host({ env: wrappedGitEnv() }).push(pushInput());

    expect(envValue("GIT_TERMINAL_PROMPT", "git-env")).toBe("0");
  });

  test.each([
    ["GH_TOKEN", "token"],
    ["GITHUB_TOKEN", "token"],
    ["GH_CONFIG_DIR", "/config/gh"],
    ["XDG_CONFIG_HOME", "/config"],
    ["GH_HOST", "github.com"],
  ])("passes the gh login variable to git push (%s)", async (name, value) => {
    await host({ env: { ...wrappedGitEnv(), [name]: value } }).push(
      pushInput(),
    );

    expect(envValue(name, "git-env")).toBe(value);
  });

  test.each(["ANTHROPIC_API_KEY", "SSH_AUTH_SOCK"])(
    "does not pass other server variables to git push (%s)",
    async (name) => {
      await host({ env: { ...wrappedGitEnv(), [name]: "secret" } }).push(
        pushInput(),
      );

      expect(envValue(name, "git-env")).toBeUndefined();
    },
  );
});

describe("create", () => {
  test("returns the number and the URL that gh prints", async () => {
    expect(await host().create(INPUT)).toEqual({
      ok: true,
      number: 42,
      url: PR_URL,
      reused: false,
    });
  });

  test("reports a pull request it created as not reused", async () => {
    expect(await host().create(INPUT)).toMatchObject({ reused: false });
  });

  test("reads the URL only from stdout, not from the hint on stderr", async () => {
    const gh = fakeGh(
      [
        "echo 'hint: use gh event listen, see https://github.com/acme/blog/pull/999' >&2",
        'echo "Creating pull request for feature/afk-1 into trunk in acme/blog"',
        `echo "${PR_URL}"`,
      ].join("\n"),
    );

    expect(await host({ command: gh }).create(INPUT)).toEqual({
      ok: true,
      number: 42,
      url: PR_URL,
      reused: false,
    });
  });

  test("passes the repository, branches and title as arguments", async () => {
    await host().create(INPUT);

    expect(recorded("args").split("\n").slice(0, 11)).toEqual([
      "pr",
      "create",
      "-R",
      "acme/blog",
      "--head",
      "feature/afk-1",
      "--base",
      "trunk",
      "--title",
      "Add search",
      "--body-file",
    ]);
  });

  test("passes the body through a file, keeping it as written", async () => {
    const body = "line 1\n$(echo no) `echo no` \"quoted\" 'single'\n";

    await host().create({ ...INPUT, body });

    expect(recorded("body")).toBe(body);
  });

  test("keeps the body out of the arguments", async () => {
    await host().create({ ...INPUT, body: "unique-body-text" });

    expect(recorded("args")).not.toContain("unique-body-text");
  });

  test("removes the body file afterwards", async () => {
    await host().create(INPUT);

    expect(existsSync(recorded("body-path"))).toBe(false);
  });

  test("removes the body file when gh fails", async () => {
    await host({ command: fakeGh("exit 1") }).create(INPUT);

    expect(existsSync(recorded("body-path"))).toBe(false);
  });

  test("runs gh in the temporary folder, outside any repository", async () => {
    await host().create(INPUT);

    expect(recorded("cwd")).toBe(`${realpathSync(tmpdir())}\n`);
  });

  test("reports the failure that gh prints", async () => {
    const gh = fakeGh("echo 'a pull request already exists' >&2\nexit 1");

    expect(await host({ command: gh }).create(INPUT)).toEqual({
      ok: false,
      detail: "gh pr create failed: a pull request already exists",
    });
  });

  test("reports an output without a pull request URL", async () => {
    const gh = fakeGh("echo 'done'");

    expect(await host({ command: gh }).create(INPUT)).toEqual({
      ok: false,
      detail: "gh pr create printed no pull request URL",
    });
  });

  test("reports a missing gh", async () => {
    const command = join(folder, "missing-gh");

    expect(await host({ command }).create(INPUT)).toEqual({
      ok: false,
      detail: "gh pr create could not run or did not finish",
    });
  });

  test("reports the exit code when gh prints nothing on stderr", async () => {
    expect(await host({ command: fakeGh("exit 3") }).create(INPUT)).toEqual({
      ok: false,
      detail: "gh pr create failed (exit 3)",
    });
  });

  test("keeps only the last 2000 characters of a long stderr", async () => {
    const gh = fakeGh(
      [
        "{ head -c 3000 /dev/zero | tr '\\0' a; head -c 2000 /dev/zero | tr '\\0' b; } >&2",
        "exit 1",
      ].join("\n"),
    );

    expect(await host({ command: gh }).create(INPUT)).toEqual({
      ok: false,
      detail: `gh pr create failed: ${"b".repeat(2000)}`,
    });
  });

  test("accepts a URL of the same repository in another letter case", async () => {
    const gh = fakeGh("echo https://github.com/Acme/Blog/pull/42");

    expect(await host({ command: gh }).create(INPUT)).toEqual({
      ok: true,
      number: 42,
      url: "https://github.com/Acme/Blog/pull/42",
      reused: false,
    });
  });

  test("rejects a URL of another repository", async () => {
    const gh = fakeGh("echo https://github.com/other/blog/pull/42");

    expect(await host({ command: gh }).create(INPUT)).toEqual({
      ok: false,
      detail: "gh pr create printed no pull request URL",
    });
  });

  test("removes the body file when gh does not finish in time", async () => {
    // exec にして、止めた gh の代わりに孫のプロセスが残らないようにする。
    // 自分で終わった gh の後も、本文のファイルは消える。止めなければ、テストの上限を超えて落ちるよう、長く眠る。
    const gh = fakeGh("exec sleep 60");

    await host({ command: gh, timeoutMs: 1000 }).create(INPUT);

    expect(existsSync(recorded("body-path"))).toBe(false);
    // 時間切れは試し直すので、作成と一覧が3回ずつ時間切れになるのを待つ。
  }, 15_000);

  describe("when gh fails transiently", () => {
    const BAD_GATEWAY =
      "pull request create failed: HTTP 502: 502 Bad Gateway (https://api.github.com/graphql)";

    // `pr create` を呼ばれた回数を `creates` に1行ずつ書き、`failures` 回目までは `failure` を実行して失敗する。
    // その後は PR の URL を出す。`pr list` には、`listing` を実行して答える。
    function flakyCreate(
      failures: number,
      failure: string,
      listing = "echo '[]'",
    ): string {
      return placeFakeCommand(
        join(folder, "gh"),
        [
          'if [ "$2" = list ]; then',
          `  echo list >> "${folder}/calls"`,
          listing,
          "  exit 0",
          "fi",
          `echo create >> "${folder}/calls"`,
          `COUNT=$(grep -c create "${folder}/calls")`,
          `if [ "$COUNT" -le ${failures} ]; then`,
          failure,
          "fi",
          `echo "${PR_URL}"`,
        ].join("\n"),
      );
    }

    function calls(): string[] {
      return recorded("calls").trim().split("\n");
    }

    // シェルの `>>` は、書く前にファイルを作る。作られただけで gh を止めると、呼び出しが残らない。
    async function waitForCall(name: string): Promise<void> {
      while (!(existsSync(join(folder, "calls")) && calls().includes(name)))
        await Bun.sleep(10);
    }

    const badGateway = `echo 'gh: ${BAD_GATEWAY}' >&2; exit 1`;

    test.each([
      ["a 5xx of GitHub", badGateway],
      [
        "a failed connection",
        "echo 'error connecting to api.github.com' >&2; exit 1",
      ],
    ])(
      "creates the pull request on a retry after %s",
      async (_case, failure) => {
        const messages: string[] = [];

        expect(
          await host({
            command: flakyCreate(1, failure),
            log: (message) => messages.push(message),
          }).create(INPUT),
        ).toEqual({ ok: true, number: 42, url: PR_URL, reused: false });
        expect(calls()).toEqual(["create", "list", "create"]);
        expect(messages).toHaveLength(1);
        expect(messages[0]).toContain("(attempt 1/3)");
      },
    );

    test("creates the pull request on a retry after a timeout", async () => {
      // exec にして、止めた gh の代わりに孫のプロセスが残らないようにする。
      const gh = flakyCreate(1, "exec sleep 30");

      expect(
        await host({ command: gh, timeoutMs: 2000 }).create(INPUT),
      ).toEqual({ ok: true, number: 42, url: PR_URL, reused: false });
      expect(calls()).toEqual(["create", "list", "create"]);
    }, 15_000);

    test("does not retry when the registry stops gh", async () => {
      // exec にして、止めた gh の代わりに孫のプロセスが残らないようにする。
      const registry = createProcessRegistry();
      const messages: string[] = [];
      const creating = host({
        command: flakyCreate(1, "exec sleep 30"),
        log: (message) => messages.push(message),
        registry,
        // 時間切れでも同じ結果になる。登録で止まらなければ、テストの上限を超えて落ちるよう、時間切れを長くする。
        timeoutMs: 60_000,
      }).create(INPUT);
      await waitForCall("create");

      registry.stopAll();

      expect((await creating).ok).toBe(false);
      expect(calls().filter((call) => call === "create")).toEqual(["create"]);
      expect(messages).toEqual([]);
    }, 15_000);

    test("ends the wait before a retry when the registry stops", async () => {
      const registry = createProcessRegistry();
      const messages: string[] = [];
      const creating = host({
        command: flakyCreate(1, badGateway),
        log: (message) => messages.push(message),
        registry,
        // 止めなければ、テストの上限を超えて待つ長さにする。
        retryDelaysMs: [60_000, 60_000],
      }).create(INPUT);
      while (messages.length === 0) await Bun.sleep(10);

      registry.stopAll();

      expect(await creating).toEqual({
        ok: false,
        detail: `gh pr create failed: gh: ${BAD_GATEWAY}`,
      });
      expect(calls()).toEqual(["create", "list"]);
    });

    test("does not wait or retry when the registry stops the listing", async () => {
      // exec にして、止めた gh の代わりに孫のプロセスが残らないようにする。
      const registry = createProcessRegistry();
      const messages: string[] = [];
      const creating = host({
        command: flakyCreate(1, badGateway, "exec sleep 30"),
        log: (message) => messages.push(message),
        registry,
        // 時間切れでも同じ結果になる。登録で止まらなければ、テストの上限を超えて落ちるよう、時間切れを長くする。
        timeoutMs: 60_000,
        retryDelaysMs: [60_000, 60_000],
      }).create(INPUT);
      await waitForCall("list");

      registry.stopAll();

      expect(await creating).toEqual({
        ok: false,
        detail: `gh pr create failed: gh: ${BAD_GATEWAY}`,
      });
      expect(calls()).toEqual(["create", "list"]);
      expect(messages).toEqual([]);
    });

    test("writes the reason of a retry on one line", async () => {
      const messages: string[] = [];

      await host({
        command: flakyCreate(
          1,
          "printf 'line one\\nHTTP 502: Bad Gateway\\nline three\\n' >&2; exit 1",
        ),
        log: (message) => messages.push(message),
      }).create(INPUT);

      expect(messages).toHaveLength(1);
      expect(messages[0]).not.toContain("\n");
      expect(messages[0]).toEndWith(
        "gh pr create failed: line one HTTP 502: Bad Gateway line three",
      );
    });

    test("uses the open pull request found before a retry instead of creating another", async () => {
      // 1回目の一覧は空で、2回目の一覧には、1回目の作成が作っていた PR が出る。
      const listing = [
        `if [ "$(grep -c list "${folder}/calls")" -ge 2 ]; then`,
        echoListed([listed(7, "https://github.com/acme/blog/pull/7")]),
        "else echo '[]'; fi",
      ].join("\n");

      expect(
        await host({ command: flakyCreate(2, badGateway, listing) }).create(
          INPUT,
        ),
      ).toEqual({
        ok: true,
        number: 7,
        url: "https://github.com/acme/blog/pull/7",
        reused: true,
      });
      expect(calls()).toEqual(["create", "list", "create", "list"]);
    });

    test("fails with the number of attempts when every attempt fails", async () => {
      const messages: string[] = [];

      expect(
        await host({
          command: flakyCreate(3, badGateway),
          log: (message) => messages.push(message),
        }).create(INPUT),
      ).toEqual({
        ok: false,
        detail: `gh pr create failed: gh: ${BAD_GATEWAY} (after 3 attempts)`,
      });
      expect(calls()).toEqual([
        "create",
        "list",
        "create",
        "list",
        "create",
        "list",
      ]);
      expect(
        messages.map((message) => message.match(/attempt \d\/3/)?.[0]),
      ).toEqual(["attempt 1/3", "attempt 2/3"]);
    });

    test.each([
      [
        "a missing permission",
        "echo 'GraphQL: Resource not accessible by integration (createPullRequest)' >&2; exit 1",
      ],
      [
        "a validation error",
        "echo 'pull request create failed: GraphQL: No commits between trunk and feature/afk-1 (createPullRequest)' >&2; exit 1",
      ],
    ])("does not retry %s", async (_case, failure) => {
      const messages: string[] = [];

      const created = await host({
        command: flakyCreate(1, failure),
        log: (message) => messages.push(message),
      }).create(INPUT);

      expect(created.ok).toBe(false);
      expect(calls()).toEqual(["create", "list"]);
      expect(messages).toEqual([]);
    });
  });

  describe("when gh cannot create the pull request", () => {
    // `pr create` は失敗し、`pr list` には `listing` を実行して答える、偽の gh の本文。
    function failingCreate(listing: string): string {
      return [
        'if [ "$ACTION" = list ]; then',
        listing,
        "exit 0",
        "fi",
        "echo 'a pull request already exists' >&2",
        "exit 1",
      ].join("\n");
    }

    const EXISTING = "https://github.com/acme/blog/pull/7";

    test("returns the open pull request of the branch", async () => {
      const gh = fakeGh(failingCreate(echoListed([listed(7, EXISTING)])));

      expect(await host({ command: gh }).create(INPUT)).toEqual({
        ok: true,
        number: 7,
        url: EXISTING,
        reused: true,
      });
    });

    test("takes the first of several open pull requests", async () => {
      const gh = fakeGh(
        failingCreate(
          echoListed([
            listed(7, EXISTING),
            listed(8, "https://github.com/acme/blog/pull/8"),
          ]),
        ),
      );

      expect(await host({ command: gh }).create(INPUT)).toMatchObject({
        number: 7,
      });
    });

    test.each([
      ["another repository", listed(5, "https://github.com/other/blog/pull/5")],
      [
        "a fork",
        listed(5, "https://github.com/acme/blog/pull/5", {
          isCrossRepository: true,
        }),
      ],
      [
        "another head commit",
        listed(5, "https://github.com/acme/blog/pull/5", {
          headRefOid: OTHER_SHA,
        }),
      ],
    ])("skips an open pull request of %s", async (_case, skipped) => {
      const gh = fakeGh(
        failingCreate(echoListed([skipped, listed(7, EXISTING)])),
      );

      expect(await host({ command: gh }).create(INPUT)).toEqual({
        ok: true,
        number: 7,
        url: EXISTING,
        reused: true,
      });
    });

    test("asks gh for the open pull requests of the head branch", async () => {
      await host({ command: fakeGh(failingCreate("echo '[]'")) }).create(INPUT);

      expect(recorded("args")).toBe(
        "pr\nlist\n-R\nacme/blog\n--head\nfeature/afk-1\n--state\nopen\n--limit\n100\n--json\nnumber,url,isCrossRepository,headRefOid\n",
      );
    });

    test.each([
      ["no open pull request", "echo '[]'"],
      ["an unreadable list", "echo 'not json'"],
      ["a list of another shape", `echo '[{"number":"7"}]'`],
      ["a failing list", "exit 1"],
      [
        "a pull request of another repository",
        echoListed([listed(7, "https://github.com/other/blog/pull/7")]),
      ],
      [
        "a URL with another number",
        echoListed([listed(7, "https://github.com/acme/blog/pull/8")]),
      ],
      [
        "a pull request from a fork",
        echoListed([listed(7, EXISTING, { isCrossRepository: true })]),
      ],
      [
        "a pull request at another head commit",
        echoListed([listed(7, EXISTING, { headRefOid: OTHER_SHA })]),
      ],
    ])("returns the failure of create with %s", async (_case, listing) => {
      const gh = fakeGh(failingCreate(listing));

      expect(await host({ command: gh }).create(INPUT)).toEqual({
        ok: false,
        detail: "gh pr create failed: a pull request already exists",
      });
    });

    test("returns the open pull request when create does not finish in time", async () => {
      // exec にして、止めた gh の代わりに孫のプロセスが残らないようにする。
      // 時間切れの後の一覧も同じ上限で動くので、負荷の高いときにも一覧が間に合う長さにする。
      const gh = fakeGh(
        [
          'if [ "$ACTION" = list ]; then',
          echoListed([listed(7, EXISTING)]),
          "exit 0",
          "fi",
          "exec sleep 30",
        ].join("\n"),
      );

      expect(
        await host({ command: gh, timeoutMs: 2000 }).create(INPUT),
      ).toEqual({ ok: true, number: 7, url: EXISTING, reused: true });
    }, 15_000);
  });

  test.each([
    ["GH_TOKEN", "token"],
    ["GITHUB_TOKEN", "token"],
    ["GH_CONFIG_DIR", "/config/gh"],
    ["XDG_CONFIG_HOME", "/config"],
  ])("passes the gh login variable to gh (%s)", async (name, value) => {
    await host({ env: { ...serverEnv(), [name]: value } }).create(INPUT);

    expect(envValue(name)).toBe(value);
  });

  test.each(["ANTHROPIC_API_KEY", "SSH_AUTH_SOCK"])(
    "does not pass other server variables to gh (%s)",
    async (name) => {
      await host({ env: { ...serverEnv(), [name]: "secret" } }).create(INPUT);

      expect(envValue(name)).toBeUndefined();
    },
  );

  test.each([
    ["GH_HOST", "github.com"],
    ["GH_PROMPT_DISABLED", "1"],
    ["LC_ALL", "C"],
    ["NO_COLOR", "1"],
  ])("pins the variable for gh (%s)", async (name, pinned) => {
    await host({
      env: { ...serverEnv(), GH_HOST: "ghe.example.com", LC_ALL: "ja_JP" },
    }).create(INPUT);

    expect(envValue(name)).toBe(pinned);
  });
});

describe("findOpen", () => {
  const OPEN = "https://github.com/acme/blog/pull/7";

  test("returns the open pull request of the branch at the commit", async () => {
    const gh = fakeGh(echoListed([listed(7, OPEN)]));

    expect(
      await host({ command: gh }).findOpen(FULL_NAME, BRANCH, HEAD_SHA),
    ).toEqual({ ok: true, number: 7, url: OPEN });
  });

  test.each([
    ["a fork", { isCrossRepository: true }],
    ["another head commit", { headRefOid: OTHER_SHA }],
  ])("returns nothing for a pull request of %s", async (_case, overrides) => {
    const gh = fakeGh(echoListed([listed(7, OPEN, overrides)]));

    expect(
      await host({ command: gh }).findOpen(FULL_NAME, BRANCH, HEAD_SHA),
    ).toBeUndefined();
  });

  test("returns nothing when gh fails", async () => {
    const gh = fakeGh("exit 1");

    expect(
      await host({ command: gh }).findOpen(FULL_NAME, BRANCH, HEAD_SHA),
    ).toBeUndefined();
  });
});

describe("rewriteBody", () => {
  // `view` には本文を返し、`edit` は通る gh。
  const VIEW_BODY = `if [ "$ACTION" = view ]; then echo '{"body":"old"}'; fi`;
  const rewrite = (body: string) => `${body} new`;

  test("writes the rewritten body", async () => {
    await host({ command: fakeGh(VIEW_BODY) }).rewriteBody({
      fullName: FULL_NAME,
      number: 42,
      rewrite,
    });

    expect(recorded("body")).toBe("old new");
  });

  test("asks gh to edit the numbered pull request", async () => {
    await host({ command: fakeGh(VIEW_BODY) }).rewriteBody({
      fullName: FULL_NAME,
      number: 42,
      rewrite,
    });

    expect(recorded("args")).toBe(
      "pr\nedit\n42\n-R\nacme/blog\n--body-file\n-\n",
    );
  });

  test("answers ok after the edit", async () => {
    expect(
      await host({ command: fakeGh(VIEW_BODY) }).rewriteBody({
        fullName: FULL_NAME,
        number: 42,
        rewrite,
      }),
    ).toEqual({ ok: true, detail: "" });
  });

  test.each([
    ["the body cannot be read", "exit 1", "gh pr view failed (exit 1)"],
    [
      "the body is not JSON",
      `if [ "$ACTION" = view ]; then echo 'not json'; fi`,
      "gh pr view printed no body",
    ],
    [
      "the body is missing",
      `if [ "$ACTION" = view ]; then echo '{}'; fi`,
      "gh pr view printed no body",
    ],
    [
      "the edit fails",
      `${VIEW_BODY}\nif [ "$ACTION" = edit ]; then exit 1; fi`,
      "gh pr edit failed (exit 1)",
    ],
  ])("fails when %s", async (_case, body, detail) => {
    expect(
      await host({ command: fakeGh(body) }).rewriteBody({
        fullName: FULL_NAME,
        number: 42,
        rewrite,
      }),
    ).toEqual({ ok: false, detail });
  });

  test("reports an edit that did not finish in time as unconfirmed", async () => {
    const gh = fakeGh(
      `${VIEW_BODY}\nif [ "$ACTION" = edit ]; then exec sleep 5; fi`,
    );

    expect(
      await host({ command: gh, timeoutMs: 1000 }).rewriteBody({
        fullName: FULL_NAME,
        number: 42,
        rewrite,
      }),
    ).toEqual({
      ok: false,
      detail: "gh pr edit could not run or did not finish",
      unconfirmed: true,
    });
  });

  test("does not report a view that did not finish in time as unconfirmed", async () => {
    const gh = fakeGh(`if [ "$ACTION" = view ]; then exec sleep 5; fi`);

    expect(
      await host({ command: gh, timeoutMs: 1000 }).rewriteBody({
        fullName: FULL_NAME,
        number: 42,
        rewrite,
      }),
    ).toEqual({
      ok: false,
      detail: "gh pr view could not run or did not finish",
    });
  });
});

describe("telling that GitHub could not be read", () => {
  // `findOpen` と `state` を1回ずつ呼び、知らせた失敗を返す。
  async function unreadOf(command: string, timeoutMs = TIMEOUT_MS) {
    const unread: string[] = [];
    const github = host({
      command,
      timeoutMs,
      onUnread: (failure) => unread.push(failure),
    });
    await github.findOpen(FULL_NAME, BRANCH, HEAD_SHA);
    await github.state(FULL_NAME, 7);
    return unread;
  }

  test.each([
    [
      "the network",
      "echo 'error connecting to api.github.com' >&2; exit 1",
      "gh_network",
    ],
    ["the login", "exit 4", "gh_unauthenticated"],
    ["another reason", "exit 1", "gh_unexpected"],
  ])("tells %s once for each call", async (_case, body, failure) => {
    expect(await unreadOf(fakeGh(body))).toEqual([failure, failure]);
  });

  test("does not tell what GitHub refused", async () => {
    const refusing = fakeGh("echo 'HTTP 403: Forbidden' >&2; exit 1");

    expect(await unreadOf(refusing)).toEqual([]);
  });

  test("tells a gh that is not there", async () => {
    expect(await unreadOf(join(folder, "missing-gh"))).toEqual([
      "gh_missing",
      "gh_missing",
    ]);
  });

  test("tells a gh that did not finish", async () => {
    expect(await unreadOf(fakeGh("exec sleep 30"), 200)).toEqual([
      "gh_timeout",
      "gh_timeout",
    ]);
  });

  test("does not tell a branch without a pull request", async () => {
    const unread: string[] = [];
    const github = host({
      command: fakeGh(echoListed([])),
      onUnread: (failure) => unread.push(failure),
    });

    await github.findOpen(FULL_NAME, BRANCH, HEAD_SHA);

    expect(unread).toEqual([]);
  });

  test("tells a state that it cannot read", async () => {
    const unread: string[] = [];
    const github = host({
      command: fakeGh("echo 'not json'"),
      onUnread: (failure) => unread.push(failure),
    });

    await github.state(FULL_NAME, 7);

    expect(unread).toEqual(["gh_unexpected"]);
  });
});

describe("state", () => {
  test.each<[string, PullRequestStatus]>([
    [
      "MERGEABLE",
      {
        state: "open",
        mergeable: "mergeable",
        baseRefName: "main",
        headSha: null,
        approved: null,
        autoMerge: null,
      },
    ],
    [
      "CONFLICTING",
      {
        state: "open",
        mergeable: "conflicting",
        baseRefName: "main",
        headSha: null,
        approved: null,
        autoMerge: null,
      },
    ],
    [
      "UNKNOWN",
      {
        state: "open",
        mergeable: "unknown",
        baseRefName: "main",
        headSha: null,
        approved: null,
        autoMerge: null,
      },
    ],
    [
      "SOMETHING_NEW",
      {
        state: "open",
        mergeable: "unknown",
        baseRefName: "main",
        headSha: null,
        approved: null,
        autoMerge: null,
      },
    ],
  ])("reads an open pull request that is %s", async (printed, expected) => {
    const gh = fakeGh(
      `echo '{"state":"OPEN","mergeable":"${printed}","baseRefName":"main"}'`,
    );

    expect(await host({ command: gh }).state(FULL_NAME, 42)).toEqual(expected);
  });

  test.each<[string, PullRequestStatus]>([
    ["MERGED", { state: "merged" }],
    ["CLOSED", { state: "closed" }],
  ])("reads the state %s", async (printed, expected) => {
    const gh = fakeGh(`echo '{"state":"${printed}","mergeable":"UNKNOWN"}'`);

    expect(await host({ command: gh }).state(FULL_NAME, 42)).toEqual(expected);
  });

  test.each<[string, string, PullRequestStatus]>([
    ["MERGED", "", { state: "merged" }],
    ["CLOSED", "", { state: "closed" }],
    ["MERGED", `,"mergeable":null`, { state: "merged" }],
    ["CLOSED", `,"mergeable":1`, { state: "closed" }],
  ])(
    "reads %s even when the mergeable field is odd (%s)",
    async (printed, field, expected) => {
      const gh = fakeGh(`echo '{"state":"${printed}"${field}}'`);

      expect(await host({ command: gh }).state(FULL_NAME, 42)).toEqual(
        expected,
      );
    },
  );

  test.each([
    ["missing", ""],
    ["null", `,"mergeable":null`],
    ["not a string", `,"mergeable":1`],
  ])(
    "reads an open pull request as unknown when the mergeable field is %s",
    async (_case, field) => {
      const gh = fakeGh(`echo '{"state":"OPEN"${field},"baseRefName":"main"}'`);

      expect(await host({ command: gh }).state(FULL_NAME, 42)).toEqual({
        state: "open",
        mergeable: "unknown",
        baseRefName: "main",
        headSha: null,
        approved: null,
        autoMerge: null,
      });
    },
  );

  test("reads the base branch of an open pull request as it is", async () => {
    const gh = fakeGh(
      `echo '{"state":"OPEN","mergeable":"MERGEABLE","baseRefName":"release/1.x"}'`,
    );

    expect(await host({ command: gh }).state(FULL_NAME, 42)).toEqual({
      state: "open",
      mergeable: "mergeable",
      baseRefName: "release/1.x",
      headSha: null,
      approved: null,
      autoMerge: null,
    });
  });

  test.each([
    ["missing", ""],
    ["null", `,"baseRefName":null`],
    ["not a string", `,"baseRefName":1`],
    ["empty", `,"baseRefName":""`],
  ])(
    "reads the base branch of an open pull request as null when it is %s",
    async (_case, field) => {
      const gh = fakeGh(
        `echo '{"state":"OPEN","mergeable":"MERGEABLE"${field}}'`,
      );

      expect(await host({ command: gh }).state(FULL_NAME, 42)).toEqual({
        state: "open",
        mergeable: "mergeable",
        baseRefName: null,
        headSha: null,
        approved: null,
        autoMerge: null,
      });
    },
  );

  test.each<[string, string, PullRequestStatus]>([
    ["MERGED", `,"baseRefName":null`, { state: "merged" }],
    ["CLOSED", `,"baseRefName":1`, { state: "closed" }],
    ["MERGED", `,"baseRefName":"main"`, { state: "merged" }],
  ])(
    "reads %s even when the base branch field is odd (%s)",
    async (printed, field, expected) => {
      const gh = fakeGh(`echo '{"state":"${printed}"${field}}'`);

      expect(await host({ command: gh }).state(FULL_NAME, 42)).toEqual(
        expected,
      );
    },
  );

  test("reads the head commit of an open pull request as it is", async () => {
    const gh = fakeGh(
      `echo '{"state":"OPEN","mergeable":"MERGEABLE","baseRefName":"main","headRefOid":"${HEAD_SHA}"}'`,
    );

    expect(await host({ command: gh }).state(FULL_NAME, 42)).toEqual({
      state: "open",
      mergeable: "mergeable",
      baseRefName: "main",
      headSha: HEAD_SHA,
      approved: null,
      autoMerge: null,
    });
  });

  test.each([
    ["missing", ""],
    ["null", `,"headRefOid":null`],
    ["not a string", `,"headRefOid":1`],
    ["empty", `,"headRefOid":""`],
  ])(
    "reads the head commit of an open pull request as null when it is %s",
    async (_case, field) => {
      const gh = fakeGh(
        `echo '{"state":"OPEN","mergeable":"MERGEABLE","baseRefName":"main"${field}}'`,
      );

      expect(await host({ command: gh }).state(FULL_NAME, 42)).toMatchObject({
        state: "open",
        headSha: null,
        approved: null,
        autoMerge: null,
      });
    },
  );

  test.each<[string, string, PullRequestStatus]>([
    ["MERGED", `,"headRefOid":null`, { state: "merged" }],
    ["CLOSED", `,"headRefOid":1`, { state: "closed" }],
    ["MERGED", `,"headRefOid":"${HEAD_SHA}"`, { state: "merged" }],
  ])(
    "reads %s even when the head commit field is odd (%s)",
    async (printed, field, expected) => {
      const gh = fakeGh(`echo '{"state":"${printed}"${field}}'`);

      expect(await host({ command: gh }).state(FULL_NAME, 42)).toEqual(
        expected,
      );
    },
  );

  describe("the review decision and the auto merge of an open pull request", () => {
    const OPEN =
      '"state":"OPEN","mergeable":"MERGEABLE","baseRefName":"main","headRefOid":"' +
      HEAD_SHA +
      '"';

    async function stateOf(extra: string) {
      const gh = fakeGh(`echo '{${OPEN}${extra}}'`);
      const status = await host({ command: gh }).state(FULL_NAME, 42);
      return status?.state === "open"
        ? { approved: status.approved, autoMerge: status.autoMerge }
        : undefined;
    }

    // gh は、レビューが要らないか、まだないときの判定を、空の文字列で出す。承認でないものとして読む。
    test.each([
      ["APPROVED", true],
      ["CHANGES_REQUESTED", false],
      ["REVIEW_REQUIRED", false],
      ["", false],
    ])("reads the review decision %p", async (printed, approved) => {
      expect(
        await stateOf(`,"reviewDecision":"${printed}","autoMergeRequest":null`),
      ).toEqual({ approved, autoMerge: false });
    });

    test.each([
      ["missing", ""],
      ["null", `,"reviewDecision":null`],
      ["not a string", `,"reviewDecision":1`],
      ["a value that gh may add later", `,"reviewDecision":"SOMETHING_NEW"`],
    ])(
      "reads the review decision as unknown when it is %s",
      async (_case, field) => {
        expect(await stateOf(`${field},"autoMergeRequest":null`)).toEqual({
          approved: null,
          autoMerge: false,
        });
      },
    );

    test("reads an auto merge that is set", async () => {
      expect(
        await stateOf(
          `,"reviewDecision":"","autoMergeRequest":{"enabledAt":"2026-12-10T00:00:00Z","mergeMethod":"SQUASH"}`,
        ),
      ).toEqual({ approved: false, autoMerge: true });
    });

    test.each([
      ["missing", ""],
      ["not an object", `,"autoMergeRequest":"yes"`],
      ["an array", `,"autoMergeRequest":[]`],
    ])(
      "reads the auto merge as unknown when it is %s",
      async (_case, field) => {
        expect(await stateOf(`,"reviewDecision":""${field}`)).toEqual({
          approved: false,
          autoMerge: null,
        });
      },
    );

    test.each([
      [
        "MERGED",
        `,"reviewDecision":null,"autoMergeRequest":1`,
        { state: "merged" },
      ],
      ["CLOSED", `,"reviewDecision":1`, { state: "closed" }],
    ] as const)(
      "reads %s even when these fields are odd",
      async (printed, field, expected) => {
        const gh = fakeGh(`echo '{"state":"${printed}"${field}}'`);

        expect(await host({ command: gh }).state(FULL_NAME, 42)).toEqual(
          expected,
        );
      },
    );
  });

  test("asks gh for the state, the mergeability, the base branch, the head commit, the review decision, the auto merge and the merge commit of the numbered pull request", async () => {
    await host({
      command: fakeGh(`echo '{"state":"OPEN","mergeable":"MERGEABLE"}'`),
    }).state(FULL_NAME, 42);

    expect(recorded("args")).toBe(
      "pr\nview\n42\n-R\nacme/blog\n--json\nstate,mergeable,baseRefName,headRefOid,reviewDecision,autoMergeRequest,mergeCommit\n",
    );
  });

  test("reads the merge commit of a merged pull request", async () => {
    const gh = fakeGh(
      `echo '{"state":"MERGED","mergeCommit":{"oid":"${"e".repeat(40)}"}}'`,
    );

    expect(await host({ command: gh }).state(FULL_NAME, 42)).toEqual({
      state: "merged",
      mergeCommitSha: "e".repeat(40),
    });
  });

  test.each([
    ["missing", ""],
    ["null", `,"mergeCommit":null`],
    ["not an object", `,"mergeCommit":"abc"`],
    ["without an oid", `,"mergeCommit":{}`],
    ["with an oid that is not a string", `,"mergeCommit":{"oid":1}`],
    ["with an oid that is not a commit id", `,"mergeCommit":{"oid":"main"}`],
  ])(
    "reads a merged pull request without a merge commit when the field is %s",
    async (_case, field) => {
      const gh = fakeGh(`echo '{"state":"MERGED"${field}}'`);

      expect(await host({ command: gh }).state(FULL_NAME, 42)).toEqual({
        state: "merged",
      });
    },
  );

  test("does not read a merge commit of a closed pull request", async () => {
    const gh = fakeGh(
      `echo '{"state":"CLOSED","mergeCommit":{"oid":"${"e".repeat(40)}"}}'`,
    );

    expect(await host({ command: gh }).state(FULL_NAME, 42)).toEqual({
      state: "closed",
    });
  });

  test.each([
    ["not JSON", "echo 'not json'"],
    ["an unknown state", `echo '{"state":"DRAFT","mergeable":"MERGEABLE"}'`],
    ["a missing state", `echo '{"mergeable":"MERGEABLE"}'`],
    ["a failing gh", `echo '{"state":"OPEN","mergeable":"MERGEABLE"}'\nexit 1`],
  ])("reads nothing from %s", async (_case, body) => {
    expect(
      await host({ command: fakeGh(body) }).state(FULL_NAME, 42),
    ).toBeUndefined();
  });

  test("reads nothing when gh cannot run", async () => {
    const command = join(folder, "missing-gh");

    expect(await host({ command }).state(FULL_NAME, 42)).toBeUndefined();
  });
});

describe("close", () => {
  test("asks gh to close the numbered pull request, without deleting the branch or commenting", async () => {
    await host({ command: fakeGh("") }).close({
      fullName: FULL_NAME,
      number: 42,
    });

    expect(recorded("args")).toBe("pr\nclose\n42\n-R\nacme/blog\n");
  });

  test("answers ok after the close", async () => {
    expect(
      await host({ command: fakeGh("") }).close({
        fullName: FULL_NAME,
        number: 42,
      }),
    ).toEqual({ ok: true, detail: "" });
  });

  test("runs gh in the temporary folder, outside any repository", async () => {
    await host({ command: fakeGh("") }).close({
      fullName: FULL_NAME,
      number: 42,
    });

    expect(recorded("cwd").trim()).toBe(realpathSync(tmpdir()));
  });

  test("puts the reason gh printed in the detail", async () => {
    const gh = fakeGh("echo 'cannot close the pull request' >&2\nexit 1");

    expect(
      await host({ command: gh }).close({ fullName: FULL_NAME, number: 42 }),
    ).toEqual({
      ok: false,
      detail: "gh pr close failed: cannot close the pull request",
      unconfirmed: false,
    });
  });

  test("reports a gh that did not finish in time as unconfirmed", async () => {
    const gh = fakeGh("exec sleep 5");

    expect(
      await host({ command: gh, timeoutMs: 1000 }).close({
        fullName: FULL_NAME,
        number: 42,
      }),
    ).toEqual({
      ok: false,
      detail: "gh pr close could not run or did not finish",
      unconfirmed: true,
    });
  });

  test("reports a missing gh as unconfirmed", async () => {
    const command = join(folder, "missing-gh");

    expect(
      await host({ command }).close({ fullName: FULL_NAME, number: 42 }),
    ).toEqual({
      ok: false,
      detail: "gh pr close could not run or did not finish",
      unconfirmed: true,
    });
  });
});

describe("addLabel", () => {
  test("asks the issues API to add the one label to the numbered pull request", async () => {
    await host({ command: fakeGh("") }).addLabel({
      fullName: FULL_NAME,
      number: 42,
      label: "afk-agent",
    });

    expect(recorded("args")).toBe(
      "api\n--method\nPOST\nrepos/acme/blog/issues/42/labels\n-f\nlabels[]=afk-agent\n",
    );
  });

  test("answers ok after the label is added", async () => {
    expect(
      await host({ command: fakeGh("") }).addLabel({
        fullName: FULL_NAME,
        number: 42,
        label: "afk-agent",
      }),
    ).toEqual({ ok: true, detail: "" });
  });

  test("puts the reason gh printed in the detail", async () => {
    const gh = fakeGh("echo 'cannot add the label' >&2\nexit 1");

    expect(
      await host({ command: gh }).addLabel({
        fullName: FULL_NAME,
        number: 42,
        label: "afk-agent",
      }),
    ).toEqual({ ok: false, detail: "gh api failed: cannot add the label" });
  });

  test.each([
    [
      "a repository name out of shape",
      "acme/blog/extra",
      "afk-agent",
      "invalid repository: acme/blog/extra",
    ],
    [
      "a label with a line break",
      FULL_NAME,
      "afk\nagent",
      'invalid label name: "afk\\nagent"',
    ],
  ])(
    "refuses %s without running gh",
    async (_name, fullName, label, detail) => {
      expect(
        await host({ command: fakeGh("") }).addLabel({
          fullName,
          number: 42,
          label,
        }),
      ).toEqual({ ok: false, detail });
      expect(existsSync(join(folder, "args"))).toBe(false);
    },
  );
});

describe("commentWithFiles", () => {
  const MARKER = "<!-- marker -->";
  const VIEWED = (comments: readonly object[]) =>
    `if [ "$ACTION" = view ]; then echo '${JSON.stringify({ comments })}'; exit 0; fi`;
  // 添えたファイルを、gh が読む時点の中身で写す。終わると、一時フォルダごと消えるため。
  const copyFiles = () =>
    `cp -R "$(dirname "$(cat "${folder}/body-path")")" "${folder}/sent"`;
  const bytes = (text: string) => new TextEncoder().encode(text);
  const INPUT = {
    fullName: FULL_NAME,
    number: 42,
    body: `${MARKER}\n\n![a](1-wide.png)`,
    marker: MARKER,
    files: [
      { name: "1-wide.png", open: async () => bytes("image") },
      {
        name: "recording.webm",
        open: async () => new Response("video").body ?? undefined,
      },
    ],
  };
  const wrote = () => existsSync(join(folder, "body"));

  test("writes one comment with the files next to the body", async () => {
    const gh = fakeGh(`${VIEWED([])}\n${copyFiles()}`);

    expect(await host({ command: gh }).commentWithFiles(INPUT)).toEqual({
      ok: true,
      detail: "",
    });

    const work = join(recorded("body-path"), "..");
    expect(recorded("args").trimEnd().split("\n")).toEqual([
      "pr",
      "comment",
      "42",
      "-R",
      FULL_NAME,
      "--body-file",
      join(work, "body.md"),
      "--attach",
      join(work, "1-wide.png"),
      "--attach",
      join(work, "recording.webm"),
    ]);
    expect([
      recorded("body"),
      recorded("sent/1-wide.png"),
      recorded("sent/recording.webm"),
      existsSync(work),
    ]).toEqual([INPUT.body, "image", "video", false]);
  });

  test("does not write again when the user already has a comment with the marker", async () => {
    const gh = fakeGh(
      VIEWED([{ body: `a\\n${MARKER}`, viewerDidAuthor: true }]),
    );

    expect([
      await host({ command: gh }).commentWithFiles(INPUT),
      wrote(),
    ]).toEqual([{ ok: true, detail: "" }, false]);
  });

  test("writes when only another person has the marker", async () => {
    const gh = fakeGh(VIEWED([{ body: MARKER, viewerDidAuthor: false }]));

    await host({ command: gh }).commentWithFiles(INPUT);

    expect(wrote()).toBe(true);
  });

  test.each([
    [
      "could not be read",
      "echo 'no access' >&2; exit 1",
      "gh pr view failed: no access",
    ],
    ["are not JSON", "echo nothing", "gh pr view printed no comments"],
    ["have another shape", "echo '{}'", "gh pr view printed no comments"],
  ])("does not write when the comments %s", async (_case, script, detail) => {
    expect([
      await host({ command: fakeGh(script) }).commentWithFiles(INPUT),
      wrote(),
    ]).toEqual([{ ok: false, detail }, false]);
  });

  test("does not write when gh cannot start", async () => {
    const command = join(folder, "no-such-gh");

    expect(await host({ command }).commentWithFiles(INPUT)).toEqual({
      ok: false,
      detail: "gh pr view could not run or did not finish",
    });
  });

  test("answers a failure when the temporary folder cannot be made", async () => {
    const temp = join(folder, "private-temp");
    mkdirSync(temp);
    usePrivateTemp(temp);
    try {
      // コメントを読んだ後に、一時フォルダを作る場所がなくなる。
      const gh = fakeGh(`rmdir "${temp}"\n${VIEWED([])}`);

      const answer = await host({ command: gh }).commentWithFiles(INPUT);

      expect([answer.ok, wrote()]).toEqual([false, false]);
      expect(answer.detail).toStartWith("could not copy the files to attach: ");
    } finally {
      usePrivateTemp(undefined);
    }
  });

  test("does not write when a file cannot be opened", async () => {
    const files = [
      ...INPUT.files,
      { name: "2-wide.png", open: async () => undefined },
    ];

    expect([
      await host({ command: fakeGh(VIEWED([])) }).commentWithFiles({
        ...INPUT,
        files,
      }),
      wrote(),
    ]).toEqual([{ ok: false, detail: "could not read 2-wide.png" }, false]);
  });

  test("answers a failure when a file breaks while it is copied", async () => {
    const files = [
      {
        name: "recording.webm",
        open: async () =>
          new ReadableStream<Uint8Array>({
            pull() {
              throw new Error("became shorter");
            },
          }),
      },
    ];

    const answer = await host({ command: fakeGh(VIEWED([])) }).commentWithFiles(
      { ...INPUT, files },
    );

    expect(answer.ok).toBe(false);
    expect(answer.detail).toStartWith("could not copy the files to attach: ");
    expect(wrote()).toBe(false);
  });

  test("puts the reason gh printed in the detail", async () => {
    const gh = fakeGh(`${VIEWED([])}\necho 'too large' >&2; exit 1`);

    expect(await host({ command: gh }).commentWithFiles(INPUT)).toEqual({
      ok: false,
      detail: "gh pr comment failed: too large",
    });
  });

  // 本番の録画と同じに、非同期の `pull` で分けて渡す。
  const streamOfBytes = (size: number) => {
    let left = size;
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        await Bun.sleep(0);
        const length = Math.min(left, 1024 * 1024);
        if (length > 0) controller.enqueue(new Uint8Array(length));
        left -= length;
        if (left === 0) controller.close();
      },
    });
  };
  const LARGE_VIDEO = {
    name: "recording.webm",
    open: async () => streamOfBytes(10_000_001),
  };

  test("adds the size of a video over the limit of the free plan when gh fails", async () => {
    const gh = fakeGh(`${VIEWED([])}\necho 'rejected' >&2; exit 1`);

    expect(
      await host({ command: gh }).commentWithFiles({
        ...INPUT,
        files: [LARGE_VIDEO],
      }),
    ).toEqual({
      ok: false,
      detail:
        "gh pr comment failed: rejected (recording.webm is 10000001 bytes; if nothing above explains the failure, the size may: GitHub can reject a video over 10 MB, depending on the plan of the repository owner and your access)",
    });
  });

  test.each([
    ["a video at the limit", "recording.webm", 10_000_000],
    ["a large image", "1-wide.png", 10_000_001],
  ])("does not blame the size of %s", async (_case, name, size) => {
    const gh = fakeGh(`${VIEWED([])}\necho 'rejected' >&2; exit 1`);

    expect(
      await host({ command: gh }).commentWithFiles({
        ...INPUT,
        files: [{ name, open: async () => streamOfBytes(size) }],
      }),
    ).toEqual({ ok: false, detail: "gh pr comment failed: rejected" });
  });

  test("posts a large video when GitHub accepts it", async () => {
    const gh = fakeGh(VIEWED([]));

    expect(
      await host({ command: gh }).commentWithFiles({
        ...INPUT,
        files: [LARGE_VIDEO],
      }),
    ).toEqual({ ok: true, detail: "" });
  });

  test("does not blame the size when gh did not finish", async () => {
    const gh = fakeGh(`${VIEWED([])}\nsleep 30`);

    expect(
      await host({ command: gh, attachTimeoutMs: 300 }).commentWithFiles({
        ...INPUT,
        files: [LARGE_VIDEO],
      }),
    ).toEqual({
      ok: false,
      detail: "gh pr comment could not run or did not finish",
    });
  });

  test("gives up the upload at its own limit", async () => {
    const gh = fakeGh(`${VIEWED([])}\nsleep 30`);

    expect(
      await host({ command: gh, attachTimeoutMs: 300 }).commentWithFiles(INPUT),
    ).toEqual({
      ok: false,
      detail: "gh pr comment could not run or did not finish",
    });
  });
});
