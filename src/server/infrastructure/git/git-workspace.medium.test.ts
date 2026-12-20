import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import { gitBlobId } from "@/server/infrastructure/git/blob-id";
import { forgeMergeAsSingleParent } from "@/server/infrastructure/git/commit-graph-forgery.test-support";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";
import {
  createProcessRegistry,
  type ProcessRegistry,
} from "@/server/infrastructure/process/process-registry";

// テストの上限。git はすぐ終わるが、負荷の高い CI でも間に合う長さにする。
const TIMEOUT_MS = 10_000;

const FULL_NAME = "acme/blog";

// 木の項目の、blob の ID の形。
const OID = expect.stringMatching(/^[0-9a-f]{40}$/);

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

// テストのリポジトリの準備と確かめのために git を動かし、標準出力を返す。失敗したら、テストを止める。
function gitOk(
  args: readonly string[],
  cwd = folder,
  stdin?: string,
  env: Readonly<Record<string, string>> = {},
): string {
  const result = Bun.spawnSync(["git", ...args], {
    cwd,
    env: { ...testGitEnv(), ...env },
    ...(stdin === undefined ? {} : { stdin: Buffer.from(stdin) }),
  });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString();
}

// origin に、`files` の変更を1つのコミットにして足し、その SHA を返す。中身が null のファイルは消す。
// push を使わず、bare の origin に作業のフォルダを指定して直接コミットする。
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
// 記録は、呼び出しごとに `ARGS <引数>`、`env` の出力、`--end--` の行を並べる。
function wrappedGitEnv(body = ""): Record<string, string> {
  const bin = join(folder, "bin");
  mkdirSync(bin, { recursive: true });
  const realGit = Bun.which("git");
  placeFakeCommand(
    join(bin, "git"),
    [
      `printf '%s\\n' "$*" >> "${folder}/calls"`,
      `{ printf 'ARGS %s\\n' "$*"; env; echo --end--; } >> "${folder}/env"`,
      body,
      `exec "${realGit}" "$@"`,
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

function callsTo(subcommand: string): string[] {
  return readFileSync(join(folder, "calls"), "utf8")
    .split("\n")
    .filter((call) => call.split(" ").includes(subcommand));
}

// 偽の git が記録した、呼び出しごとの引数と環境。
function recordedCalls(): { args: string[]; env: Map<string, string> }[] {
  return readFileSync(join(folder, "env"), "utf8")
    .split("--end--\n")
    .filter((record) => record !== "")
    .map((record) => {
      const [first = "", ...lines] = record.trimEnd().split("\n");
      return {
        args: first.replace(/^ARGS /, "").split(" "),
        env: new Map(
          lines.map((line) => {
            const equals = line.indexOf("=");
            return [line.slice(0, equals), line.slice(equals + 1)];
          }),
        ),
      };
    });
}

// `subcommand` の最初の呼び出しで、git が受け取った環境変数の値。
function envSeenBy(subcommand: string, name: string): string | undefined {
  return recordedCalls()
    .find((call) => call.args.includes(subcommand))
    ?.env.get(name);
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

// 複製の `refs/remotes/origin/` の参照を、`<sha> <名前>` の行で返す。
function trackedRefs(): string[] {
  const clone = join(repos, "acme", "blog.git");
  return gitOk([
    `--git-dir=${clone}`,
    "for-each-ref",
    "--format=%(objectname) %(refname)",
    "refs/remotes/origin/",
  ])
    .trim()
    .split("\n")
    .filter((line) => line !== "");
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
    await worktreeAt(sha, "feature/afk-2");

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

  test("throws for a name that is not owner/name", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });

    const read = workspace().readFile("../blog", sha, "README.md");

    expect(await rejection(read)).toEqual(
      new Error("invalid repository name: ../blog"),
    );
  });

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
      { path: ".claude/skills/review/SKILL.md", kind: "file", oid: OID },
      { path: ".claude/skills/review/ref/guide.md", kind: "file", oid: OID },
    ]);
  });

  test("lists the blob id of a file as git computes it", async () => {
    const sha = commitToOrigin({ "docs/guide.md": "guide\n" });
    await synced();

    expect(
      (await workspace().listFiles(FULL_NAME, sha, "docs")).map(
        (entry) => entry.oid,
      ),
    ).toEqual([gitBlobId(new TextEncoder().encode("guide\n"), 40)]);
  });

  test("tells symbolic links and submodules apart from files", async () => {
    mkdirSync(join(seed, ".claude/agents"), { recursive: true });
    writeFileSync(join(seed, ".claude/agents/run.md"), "run\n");
    chmodSync(join(seed, ".claude/agents/run.md"), 0o755);
    symlinkSync("run.md", join(seed, ".claude/agents/link.md"));
    const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
    gitOk([...at, "add", "--all"]);
    gitOk([
      ...at,
      "update-index",
      "--add",
      "--cacheinfo",
      `160000,${"1".repeat(40)},.claude/agents/sub.md`,
    ]);
    gitOk([...at, "commit", "--quiet", "--message", "entries"]);
    const sha = gitOk([...at, "rev-parse", "HEAD"]).trim();
    await synced();

    expect(
      await workspace().listFiles(FULL_NAME, sha, ".claude/agents"),
    ).toEqual([
      { path: ".claude/agents/link.md", kind: "symlink", oid: OID },
      { path: ".claude/agents/run.md", kind: "file", oid: OID },
      { path: ".claude/agents/sub.md", kind: "submodule", oid: "1".repeat(40) },
    ]);
  });

  test("lists the whole repository for an empty folder path", async () => {
    const sha = commitToOrigin({
      "README.md": "hello\n",
      "docs/guide.md": "guide\n",
    });
    await synced();

    expect(await workspace().listFiles(FULL_NAME, sha, "")).toEqual([
      { path: "README.md", kind: "file", oid: OID },
      { path: "docs/guide.md", kind: "file", oid: OID },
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

describe("listFiles on a commit the clone does not have", () => {
  test.each([
    ["a folder", ".claude/agents"],
    ["the whole repository", ""],
  ])("throws instead of returning nothing (%s)", async (_case, dir) => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();

    const message = await workspace()
      .listFiles(FULL_NAME, "a".repeat(40), dir)
      .then(
        () => "",
        (error: unknown) => (error instanceof Error ? error.message : ""),
      );

    expect(message).toStartWith("git ls-tree");
  });
});

describe("listFiles on a commit whose tree cannot be read", () => {
  // 木のオブジェクトがない、壊れたコミットを、複製に直に足して、その SHA を返す。コミットは読めるが、木は読めない。
  function commitWithoutTree(): string {
    const clone = join(repos, "acme", "blog.git");
    const source = join(folder, "broken-commit");
    writeFileSync(
      source,
      [
        `tree ${"1".repeat(40)}`,
        "author Test <test@example.com> 1700000000 +0000",
        "committer Test <test@example.com> 1700000000 +0000",
        "",
        "broken",
        "",
      ].join("\n"),
    );
    return gitOk([
      `--git-dir=${clone}`,
      "hash-object",
      "-t",
      "commit",
      "-w",
      "--literally",
      source,
    ]).trim();
  }

  test("throws for the root, which exists whenever the commit does", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const sha = commitWithoutTree();

    const message = await workspace()
      .listFiles(FULL_NAME, sha, "")
      .then(
        () => "",
        (error: unknown) => (error instanceof Error ? error.message : ""),
      );

    expect(message).toStartWith("git ls-tree failed");
  });

  test("returns nothing for a folder, because the commit probe cannot tell it from a missing one", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();
    const sha = commitWithoutTree();

    expect(await workspace().listFiles(FULL_NAME, sha, "skills")).toEqual([]);
  });
});

describe("exportDirectory", () => {
  // 動かす git のリポジトリの準備として、実行ビット、バイナリ、シンボリックリンクを含む1つのコミットを作る。
  function commitSkill(): string {
    const skill = join(seed, ".claude/skills/lint");
    mkdirSync(join(skill, "scripts"), { recursive: true });
    writeFileSync(join(skill, "SKILL.md"), "skill\n");
    writeFileSync(join(skill, "scripts/run.sh"), "#!/bin/sh\necho lint\n");
    chmodSync(join(skill, "scripts/run.sh"), 0o755);
    writeFileSync(join(skill, "icon.bin"), BINARY);
    symlinkSync("SKILL.md", join(skill, "alias.md"));
    return commitToOrigin({ "README.md": "hello\n" });
  }

  const BINARY = new Uint8Array([0, 255, 128, 10, 13, 0, 200]);

  test("puts the files of the folder under the destination without the leading path", async () => {
    const sha = commitSkill();
    await synced();
    const dest = join(folder, "out", "lint");

    await workspace().exportDirectory(
      FULL_NAME,
      sha,
      ".claude/skills/lint",
      dest,
    );

    expect(readFileSync(join(dest, "SKILL.md"), "utf8")).toBe("skill\n");
  });

  test("keeps the executable bit", async () => {
    const sha = commitSkill();
    await synced();
    const dest = join(folder, "out");

    await workspace().exportDirectory(
      FULL_NAME,
      sha,
      ".claude/skills/lint",
      dest,
    );

    expect(lstatSync(join(dest, "scripts/run.sh")).mode & 0o111).not.toBe(0);
  });

  test("keeps a binary file byte for byte", async () => {
    const sha = commitSkill();
    await synced();
    const dest = join(folder, "out");

    await workspace().exportDirectory(
      FULL_NAME,
      sha,
      ".claude/skills/lint",
      dest,
    );

    expect(new Uint8Array(readFileSync(join(dest, "icon.bin")))).toEqual(
      BINARY,
    );
  });

  test("keeps a symlink as a symlink", async () => {
    const sha = commitSkill();
    await synced();
    const dest = join(folder, "out");

    await workspace().exportDirectory(
      FULL_NAME,
      sha,
      ".claude/skills/lint",
      dest,
    );

    expect(readlinkSync(join(dest, "alias.md"))).toBe("SKILL.md");
  });

  test("does not extract a symlink that points outside the folder", async () => {
    mkdirSync(join(seed, "skill"), { recursive: true });
    symlinkSync("/etc/passwd", join(seed, "skill/escape"));
    const sha = commitToOrigin({ "skill/SKILL.md": "skill\n" });
    await synced();
    const dest = join(folder, "out");

    await workspace().exportDirectory(FULL_NAME, sha, "skill", dest);

    expect(readdirSync(dest)).toEqual(["SKILL.md"]);
  });

  test("exports the folder as it was at the commit", async () => {
    const first = commitToOrigin({ ".claude/skills/lint/SKILL.md": "first\n" });
    commitToOrigin({ ".claude/skills/lint/SKILL.md": "second\n" });
    await synced();
    const dest = join(folder, "out");

    await workspace().exportDirectory(
      FULL_NAME,
      first,
      ".claude/skills/lint",
      dest,
    );

    expect(readFileSync(join(dest, "SKILL.md"), "utf8")).toBe("first\n");
  });

  test("leaves no temporary archive behind", async () => {
    // 共有の一時フォルダは、同時に動くほかのテストやサーバーも使うので、テストの間だけ、このテストだけのフォルダに変えて戻す。
    const sha = commitSkill();
    await synced();
    const scratch = join(folder, "scratch");
    mkdirSync(scratch);
    const original = process.env.TMPDIR;
    process.env.TMPDIR = scratch;
    try {
      await workspace().exportDirectory(
        FULL_NAME,
        sha,
        ".claude/skills/lint",
        join(folder, "out"),
      );
    } finally {
      if (original === undefined) Reflect.deleteProperty(process.env, "TMPDIR");
      else process.env.TMPDIR = original;
    }

    expect(readdirSync(scratch)).toEqual([]);
  });

  test("throws for a folder that is not in the commit", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await synced();

    const exported = workspace().exportDirectory(
      FULL_NAME,
      sha,
      ".claude/skills/lint",
      join(folder, "out"),
    );

    expect(String(await rejection(exported))).toContain("git archive failed");
  });

  test("throws for a name that is not owner/name", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });

    const exported = workspace().exportDirectory(
      "../blog",
      sha,
      ".claude",
      join(folder, "out"),
    );

    expect(await rejection(exported)).toEqual(
      new Error("invalid repository name: ../blog"),
    );
  });

  test("throws when git cannot start", async () => {
    const sha = commitSkill();
    await synced();

    const exported = workspace({ env: envWithoutGit() }).exportDirectory(
      FULL_NAME,
      sha,
      ".claude/skills/lint",
      join(folder, "out"),
    );

    expect(await rejection(exported)).toEqual(
      new Error("git archive could not run or did not finish"),
    );
  });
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
      new Error("git worktree could not run or did not finish"),
    );
  });
});

describe("listPaths", () => {
  test("returns every tracked path, nested ones included, in name order", async () => {
    const sha = commitToOrigin({
      "src/app/main.ts": "main\n",
      "src/util.ts": "util\n",
      "README.md": "hello\n",
    });
    await synced();

    expect(await workspace().listPaths(FULL_NAME, sha)).toEqual([
      "README.md",
      "src/app/main.ts",
      "src/util.ts",
    ]);
  });

  test("keeps names with spaces and newlines whole", async () => {
    const sha = commitToOrigin({
      "docs/read me.md": "a\n",
      "odd\nname.txt": "b\n",
    });
    await synced();

    expect(await workspace().listPaths(FULL_NAME, sha)).toEqual([
      "docs/read me.md",
      "odd\nname.txt",
    ]);
  });

  test("lists symbolic links and submodules as paths", async () => {
    symlinkSync("README.md", join(seed, "link.md"));
    writeFileSync(join(seed, "README.md"), "hello\n");
    const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
    gitOk([...at, "add", "--all"]);
    gitOk([
      ...at,
      "update-index",
      "--add",
      "--cacheinfo",
      `160000,${"1".repeat(40)},vendor/sub`,
    ]);
    gitOk([...at, "commit", "--quiet", "--message", "entries"]);
    const sha = gitOk([...at, "rev-parse", "HEAD"]).trim();
    await synced();

    expect(await workspace().listPaths(FULL_NAME, sha)).toEqual([
      "README.md",
      "link.md",
      "vendor/sub",
    ]);
  });

  test("throws when git fails", async () => {
    commitToOrigin({ "README.md": "hello\n" });
    await synced();

    expect(
      await rejection(workspace().listPaths(FULL_NAME, "1".repeat(40))),
    ).toMatchObject({
      message: expect.stringContaining("git ls-tree failed"),
    });
  });

  test.each(["-r", "--output=x"])(
    "reads a commit argument starting with a dash as a name, not an option (%s)",
    async (sha) => {
      commitToOrigin({ "README.md": "hello\n" });
      await synced();

      expect(
        await rejection(workspace().listPaths(FULL_NAME, sha)),
      ).toMatchObject({
        message: expect.stringContaining("Not a valid object name"),
      });
    },
  );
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
      "feat: add b\n\nCo-Authored-By: afk-factory <noreply@afk-factory.invalid>",
    );

    expect(await workspace().commitsBetween(FULL_NAME, sha, second)).toEqual([
      { sha: first, message: "feat: add a" },
      {
        sha: second,
        message:
          "feat: add b\n\nCo-Authored-By: afk-factory <noreply@afk-factory.invalid>",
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

    expect(
      (await workspace().commitsBetween(FULL_NAME, sha, first)).map(
        (commit) => commit.sha,
      ),
    ).toEqual([first]);
  });

  test("lists the real commits when a graft file of the clone cuts the history", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const first = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    const second = commitIn(path, { "b.txt": "b\n" }, "feat: add b");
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

describe("pullRequestCommits", () => {
  const SIGNED =
    "feat: add a\n\nCo-Authored-By: afk-factory <noreply@afk-factory.invalid>";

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

describe("branchHead", () => {
  test("returns the commit at the tip of the branch", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const head = commitIn(path, { "a.txt": "a\n" }, "feat: add a");

    expect(await workspace().branchHead(path, "feature/afk-1")).toBe(head);
  });

  test("reads the branch, not HEAD", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const tip = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    gitOk(["checkout", "--quiet", "--detach"], path);
    commitIn(path, { "b.txt": "b\n" }, "feat: add b");

    expect(await workspace().branchHead(path, "feature/afk-1")).toBe(tip);
  });

  test("returns undefined for a branch that does not exist", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);

    expect(await workspace().branchHead(path, "feature/other")).toBeUndefined();
  });

  test("throws when git fails", async () => {
    const plain = join(folder, "plain");
    mkdirSync(plain);

    expect(
      await rejection(workspace().branchHead(plain, "feature/afk-1")),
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

describe("changesSince", () => {
  test("lists the files that the new commits add, change and delete, with their status", async () => {
    const sha = commitToOrigin({
      "README.md": "hello\n",
      "old.txt": "old\n",
      "CLAUDE.md": "rules\n",
    });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "README.md"), "changed\n");
    rmSync(join(path, "old.txt"));
    gitOk(["mv", "CLAUDE.md", "docs-CLAUDE.md"], path);
    const head = commitIn(
      path,
      { ".claude/settings.json": "{}\n" },
      "chore: change",
    );

    expect(await workspace().changesSince(FULL_NAME, sha, head)).toEqual([
      {
        status: "A",
        path: ".claude/settings.json",
        oldMode: "000000",
        newMode: "100644",
      },
      { status: "D", path: "CLAUDE.md", oldMode: "100644", newMode: "000000" },
      { status: "M", path: "README.md", oldMode: "100644", newMode: "100644" },
      {
        status: "A",
        path: "docs-CLAUDE.md",
        oldMode: "000000",
        newMode: "100644",
      },
      { status: "D", path: "old.txt", oldMode: "100644", newMode: "000000" },
    ]);
  });

  test("reports a file replaced by a symbolic link as changed", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n", "a.txt": "a\n" });
    const path = await worktreeAt(sha);
    rmSync(join(path, "README.md"));
    symlinkSync("a.txt", join(path, "README.md"));
    const head = commitIn(path, {}, "chore: link");

    expect(await workspace().changesSince(FULL_NAME, sha, head)).toEqual([
      { status: "M", path: "README.md", oldMode: "100644", newMode: "120000" },
    ]);
  });

  test("lists a submodule change that .gitmodules hides", async () => {
    const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
    const link = (oid: string) =>
      gitOk([
        ...at,
        "update-index",
        "--add",
        "--cacheinfo",
        `160000,${oid},vendor/lib`,
      ]);
    mkdirSync(seed, { recursive: true });
    writeFileSync(
      join(seed, ".gitmodules"),
      '[submodule "lib"]\n\tpath = vendor/lib\n\turl = ../lib\n\tignore = all\n',
    );
    gitOk([...at, "add", ".gitmodules"]);
    link("1".repeat(40));
    gitOk([...at, "commit", "--quiet", "--message", "link"]);
    const sha = gitOk([...at, "rev-parse", "HEAD"]).trim();
    const path = await worktreeAt(sha);
    gitOk(
      ["update-index", "--cacheinfo", `160000,${"2".repeat(40)},vendor/lib`],
      path,
    );
    gitOk(["commit", "--quiet", "--message", "bump"], path);
    const head = gitOk(["rev-parse", "HEAD"], path).trim();

    expect(
      (await workspace().changesSince(FULL_NAME, sha, head)).map(
        (change) => change.path,
      ),
    ).toEqual(["vendor/lib"]);
  });

  test("leaves out the changes that are not committed", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    writeFileSync(join(path, "README.md"), "changed\n");

    expect(await workspace().changesSince(FULL_NAME, sha, sha)).toEqual([]);
  });

  test("leaves out the commits after the given commit", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const verified = commitIn(path, { "a.txt": "a\n" }, "feat: add a");
    commitIn(path, { "b.txt": "b\n" }, "feat: add b");

    expect(await workspace().changesSince(FULL_NAME, sha, verified)).toEqual([
      { status: "A", path: "a.txt", oldMode: "000000", newMode: "100644" },
    ]);
  });
});

// エージェントが worktree の設定だけで書ける、差分の出力を絞る設定を置く。
// `diff.relative` と、worktree の親を指す `core.worktree` で、worktree の下のパスだけが出る。
function plantRelativeDiff(path: string): void {
  gitOk(["config", "extensions.worktreeConfig", "true"], path);
  const file = gitOk(
    ["rev-parse", "--path-format=absolute", "--git-path", "config.worktree"],
    path,
  ).trim();
  writeFileSync(
    file,
    `[core]\n\tbare = false\n\tworktree = ${dirname(path)}\n[diff]\n\trelative = true\n`,
  );
}

describe("changesSince under a worktree config the agent planted", () => {
  // 作業のフォルダの git に問うと、ワークフローの変更が見えない。この試験が、下の試験の前提である。
  test("hides a changed workflow from a plain git diff in the worktree", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const head = commitIn(
      path,
      { ".github/workflows/ci.yml": "on: push\njobs: {}\n" },
      "chore: workflow",
    );
    plantRelativeDiff(path);

    expect(
      gitOk(["diff", "--raw", "-z", "--no-renames", sha, head, "--"], path),
    ).toBe("");
  });

  test("still lists a changed workflow", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    const head = commitIn(
      path,
      { ".github/workflows/ci.yml": "on: push\njobs: {}\n" },
      "chore: workflow",
    );
    plantRelativeDiff(path);

    expect(
      (await workspace().changesSince(FULL_NAME, sha, head)).map(
        (change) => change.path,
      ),
    ).toEqual([".github/workflows/ci.yml"]);
  });
});

function cloneDir(): string {
  return join(repos, "acme", "blog.git");
}

// 複製の中で、`path` の後の側の blob を、`content` の blob に置き換える ref を作る。
function replaceNewBlob(to: string, path: string, content: string): void {
  const real = gitOk([
    `--git-dir=${cloneDir()}`,
    "rev-parse",
    `${to}:${path}`,
  ]).trim();
  writeFileSync(join(folder, "fake"), content);
  const fake = gitOk([
    `--git-dir=${cloneDir()}`,
    "hash-object",
    "-w",
    join(folder, "fake"),
  ]).trim();
  gitOk([`--git-dir=${cloneDir()}`, "replace", real, fake]);
}

// 着手のコミットと、ワークフローを変えたコミットを、origin に作る。
// ワークフローを変え、実行の権限を付け、リンクを足し、バイナリを足し、サブモジュールを足す。
function commitTreeChanges(): { readonly from: string; readonly to: string } {
  const from = commitToOrigin({
    ".github/workflows/ci.yml": "on: push\njobs: {}\n",
    "run.sh": "echo hi\n",
  });
  writeFileSync(
    join(seed, ".github/workflows/ci.yml"),
    "on: pull_request\njobs: {}\n",
  );
  chmodSync(join(seed, "run.sh"), 0o755);
  symlinkSync("../../run.sh", join(seed, ".github/workflows/link.yml"));
  writeFileSync(join(seed, "logo.bin"), Buffer.from([0, 1, 2, 3]));
  const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
  gitOk([...at, "add", "--all"]);
  gitOk([
    ...at,
    "update-index",
    "--add",
    "--cacheinfo",
    `160000,${"1".repeat(40)},vendor/lib`,
  ]);
  gitOk([...at, "commit", "--quiet", "--message", "change"]);
  return { from, to: gitOk([...at, "rev-parse", "HEAD"]).trim() };
}

describe("treeDiff", () => {
  test("lists the changes with their modes", async () => {
    const { from, to } = commitTreeChanges();
    await synced();

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    expect(
      entries.map(({ status, path, oldMode, newMode }) => ({
        status,
        path,
        oldMode,
        newMode,
      })),
    ).toEqual([
      {
        status: "M",
        path: ".github/workflows/ci.yml",
        oldMode: "100644",
        newMode: "100644",
      },
      {
        status: "A",
        path: ".github/workflows/link.yml",
        oldMode: "000000",
        newMode: "120000",
      },
      { status: "A", path: "logo.bin", oldMode: "000000", newMode: "100644" },
      { status: "M", path: "run.sh", oldMode: "100644", newMode: "100755" },
      { status: "A", path: "vendor/lib", oldMode: "000000", newMode: "160000" },
    ]);
  });

  test.each([
    ["a changed line", ".github/workflows/ci.yml", [1, 1]],
    ["only the mode", "run.sh", [0, 0]],
  ])("counts the added and deleted lines (%s)", async (_case, path, counts) => {
    const { from, to } = commitTreeChanges();
    await synced();

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    const entry = entries.find((candidate) => candidate.path === path);
    expect([entry?.added, entry?.deleted]).toEqual(counts);
  });

  test("leaves the missing side without an object", async () => {
    const { from, to } = commitTreeChanges();
    await synced();

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    expect(
      entries.find((entry) => entry.path === "logo.bin")?.oldOid,
    ).toBeNull();
  });

  test("leaves the counts unknown for a file with a NUL", async () => {
    const { from, to } = commitTreeChanges();
    await synced();

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    const entry = entries.find((candidate) => candidate.path === "logo.bin");
    expect([entry?.added, entry?.deleted]).toEqual([null, null]);
  });

  test("lists a submodule change that the clone config hides", async () => {
    const { from, to } = commitTreeChanges();
    await synced();
    gitOk([
      `--git-dir=${cloneDir()}`,
      "config",
      "diff.ignoreSubmodules",
      "all",
    ]);

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    expect(entries.map((entry) => entry.path)).toContain("vendor/lib");
  });

  test("keeps the order by path against a configured order file", async () => {
    const { from, to } = commitTreeChanges();
    await synced();
    writeFileSync(join(folder, "order"), "vendor/lib\nrun.sh\n");
    gitOk([
      `--git-dir=${cloneDir()}`,
      "config",
      "diff.orderFile",
      join(folder, "order"),
    ]);

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    expect(entries.map((entry) => entry.path)).toEqual([
      ".github/workflows/ci.yml",
      ".github/workflows/link.yml",
      "logo.bin",
      "run.sh",
      "vendor/lib",
    ]);
  });

  test("counts the real objects through a replace ref", async () => {
    const { from, to } = commitTreeChanges();
    await synced();
    replaceNewBlob(to, ".github/workflows/ci.yml", "on: fake\n");

    const entries = await workspace().treeDiff(FULL_NAME, from, to);

    const entry = entries.find(
      (candidate) => candidate.path === ".github/workflows/ci.yml",
    );
    expect([entry?.added, entry?.deleted]).toEqual([1, 1]);
  });

  test.each(["--all", "feature/afk-1", "abc"])(
    "refuses a start that is not a commit sha (%s)",
    async (value) => {
      const { to } = commitTreeChanges();
      await synced();

      expect(
        await rejection(workspace().treeDiff(FULL_NAME, value, to)),
      ).toMatchObject({ message: `invalid commit sha: ${value}` });
    },
  );

  test.each(["--all", "feature/afk-1", "abc"])(
    "refuses an end that is not a commit sha (%s)",
    async (value) => {
      const { from } = commitTreeChanges();
      await synced();

      expect(
        await rejection(workspace().treeDiff(FULL_NAME, from, value)),
      ).toMatchObject({ message: `invalid commit sha: ${value}` });
    },
  );
});

describe("listSymlinks", () => {
  test("lists the symbolic links of the commit, also at a nested path", async () => {
    const { to } = commitTreeChanges();
    await synced();

    expect(await workspace().listSymlinks(FULL_NAME, to)).toEqual([
      { path: ".github/workflows/link.yml" },
    ]);
  });

  test.each(["--all", "feature/afk-1", "abc"])(
    "refuses a value that is not a commit sha (%s)",
    async (value) => {
      commitTreeChanges();
      await synced();

      expect(
        await rejection(workspace().listSymlinks(FULL_NAME, value)),
      ).toMatchObject({ message: `invalid commit sha: ${value}` });
    },
  );
});

describe("listSymlinks (none)", () => {
  test("returns no link for a commit without one", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await synced();

    expect(await workspace().listSymlinks(FULL_NAME, sha)).toEqual([]);
  });
});

describe("readBlob", () => {
  // 差分から、パスの後の側のオブジェクトを引く。
  async function newOidOf(path: string): Promise<string> {
    const { from, to } = commitTreeChanges();
    await synced();
    const entries = await workspace().treeDiff(FULL_NAME, from, to);
    const oid = entries.find((entry) => entry.path === path)?.newOid;
    if (oid == null) throw new Error(`no object for ${path}`);
    return oid;
  }

  test("reads a text file", async () => {
    const oid = await newOidOf(".github/workflows/ci.yml");

    expect(await workspace().readBlob(FULL_NAME, oid, 1024)).toEqual({
      kind: "text",
      text: "on: pull_request\njobs: {}\n",
    });
  });

  test("tells a file with a NUL as binary", async () => {
    const oid = await newOidOf("logo.bin");

    expect(await workspace().readBlob(FULL_NAME, oid, 1024)).toEqual({
      kind: "binary",
    });
  });

  test("reads the real object through a replace ref", async () => {
    const oid = await newOidOf(".github/workflows/ci.yml");
    writeFileSync(join(folder, "fake"), "on: fake\n");
    const fake = gitOk([
      `--git-dir=${cloneDir()}`,
      "hash-object",
      "-w",
      join(folder, "fake"),
    ]).trim();
    gitOk([`--git-dir=${cloneDir()}`, "replace", oid, fake]);

    expect(await workspace().readBlob(FULL_NAME, oid, 1024)).toEqual({
      kind: "text",
      text: "on: pull_request\njobs: {}\n",
    });
  });

  test("does not read a file over the limit", async () => {
    const oid = await newOidOf(".github/workflows/ci.yml");

    expect(await workspace().readBlob(FULL_NAME, oid, 4)).toEqual({
      kind: "too_large",
    });
  });
});

describe("readTreeFile", () => {
  // 設定のファイルを、いろいろな種類で置いたコミットを、origin に作る。
  // 普通のファイル、シンボリックリンク、サブモジュール、フォルダ、バイナリ、大きいファイル。
  function commitConfigFiles(): string {
    commitToOrigin({
      ".npmrc": "registry=https://npm.example/\n",
      "app/bunfig.toml": "[install]\n",
      "bin/.npmrc": Buffer.from([0, 1, 2]).toString("latin1"),
      "big/.npmrc": "x".repeat(2_000),
      "dir/.npmrc/inner": "inner\n",
      "jp/.npmrc": "# あいう\n",
    });
    symlinkSync("../.npmrc", join(seed, "app/.npmrc"));
    const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
    gitOk([...at, "add", "--all"]);
    gitOk([
      ...at,
      "update-index",
      "--add",
      "--cacheinfo",
      `160000,${"1".repeat(40)},sub/.npmrc`,
    ]);
    gitOk([...at, "commit", "--quiet", "--message", "config files"]);
    return gitOk([...at, "rev-parse", "HEAD"]).trim();
  }

  async function read(path: string, maxBytes = 1_000) {
    const sha = commitConfigFiles();
    await synced();
    return workspace().readTreeFile(FULL_NAME, sha, path, maxBytes);
  }

  test("reads a regular file", async () => {
    expect(await read(".npmrc")).toEqual({
      kind: "text",
      text: "registry=https://npm.example/\n",
    });
  });

  test("reads a regular file in a folder", async () => {
    expect(await read("app/bunfig.toml")).toEqual({
      kind: "text",
      text: "[install]\n",
    });
  });

  test("does not read the target of a symbolic link", async () => {
    expect(await read("app/.npmrc")).toEqual({ kind: "not_regular" });
  });

  test("does not read a submodule", async () => {
    expect(await read("sub/.npmrc")).toEqual({ kind: "not_regular" });
  });

  test("does not read a folder", async () => {
    expect(await read("dir/.npmrc")).toEqual({ kind: "not_regular" });
  });

  test("says that a missing file is absent", async () => {
    expect(await read("none/.npmrc")).toEqual({ kind: "absent" });
  });

  test("does not take a longer name for the path", async () => {
    expect(await read(".npm")).toEqual({ kind: "absent" });
  });

  test("tells a file with a NUL as binary", async () => {
    expect(await read("bin/.npmrc")).toEqual({ kind: "binary" });
  });

  test("does not read a file over the limit", async () => {
    expect(await read("big/.npmrc")).toEqual({ kind: "too_large" });
  });

  test("checks the size in bytes, not in characters", async () => {
    // 「# あいう\n」は、7文字で、13バイト。
    expect(await read("jp/.npmrc", 10)).toEqual({ kind: "too_large" });
  });

  test("reads a file that is exactly at the limit", async () => {
    expect((await read("jp/.npmrc", 13)).kind).toBe("text");
  });

  test("throws when git cannot read the commit, instead of saying absent", async () => {
    commitConfigFiles();
    await synced();

    expect(
      await rejection(
        workspace().readTreeFile(FULL_NAME, "f".repeat(40), ".npmrc", 1_000),
      ),
    ).toBeInstanceOf(Error);
  });

  test.each(["--all", "feature/afk-1", "abc"])(
    "refuses a value that is not a commit sha (%s)",
    async (value) => {
      commitConfigFiles();
      await synced();

      expect(
        await rejection(
          workspace().readTreeFile(FULL_NAME, value, ".npmrc", 1_000),
        ),
      ).toMatchObject({ message: `invalid commit sha: ${value}` });
    },
  );

  test("reads the real object through a replace ref", async () => {
    const sha = commitConfigFiles();
    await synced();
    const oid = gitOk([
      `--git-dir=${cloneDir()}`,
      "rev-parse",
      `${sha}:.npmrc`,
    ]).trim();
    writeFileSync(join(folder, "fake"), "registry=https://fake.example/\n");
    const fake = gitOk([
      `--git-dir=${cloneDir()}`,
      "hash-object",
      "-w",
      join(folder, "fake"),
    ]).trim();
    gitOk([`--git-dir=${cloneDir()}`, "replace", oid, fake]);

    expect(
      await workspace().readTreeFile(FULL_NAME, sha, ".npmrc", 1_000),
    ).toEqual({ kind: "text", text: "registry=https://npm.example/\n" });
  });
});

describe("blobSizes", () => {
  // 差分から、パスの後の側のオブジェクトを引く。
  async function newOidOf(path: string): Promise<string> {
    const { from, to } = commitTreeChanges();
    await synced();
    const entries = await workspace().treeDiff(FULL_NAME, from, to);
    const oid = entries.find((entry) => entry.path === path)?.newOid;
    if (oid == null) throw new Error(`no object for ${path}`);
    return oid;
  }

  test("reads the sizes of the blobs", async () => {
    const oid = await newOidOf(".github/workflows/ci.yml");

    expect(await workspace().blobSizes(FULL_NAME, [oid])).toEqual(
      new Map([[oid, "on: pull_request\njobs: {}\n".length]]),
    );
  });

  test("reads nothing for no blob", async () => {
    expect(await workspace().blobSizes(FULL_NAME, [])).toEqual(new Map());
  });

  test("fails for an object that is not in the clone", async () => {
    await newOidOf(".github/workflows/ci.yml");

    const error = await workspace()
      .blobSizes(FULL_NAME, ["1".repeat(40)])
      .then(
        () => undefined,
        (reason: unknown) => reason,
      );

    expect(error).toBeInstanceOf(Error);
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

  test("deletes the local branch", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);

    await workspace().removeWorktree(FULL_NAME, path, "feature/afk-1");

    expect(branchExists("feature/afk-1")).toBe(false);
  });

  test("keeps the local branch when no branch is given", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);

    await workspace().removeWorktree(FULL_NAME, path, null);

    expect(branchExists("feature/afk-1")).toBe(true);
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

  test("does nothing when the repository was never cloned", async () => {
    const removal = workspace().removeWorktree(
      FULL_NAME,
      join(folder, "runs", "gone"),
      "feature/afk-9",
    );

    expect(await rejection(removal)).toBeUndefined();
  });

  test("throws when the worktree is locked", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    const path = await worktreeAt(sha);
    gitOk(["worktree", "lock", path], path);

    const removal = workspace().removeWorktree(
      FULL_NAME,
      path,
      "feature/afk-1",
    );

    expect(await rejection(removal)).toMatchObject({
      message: expect.stringContaining("git worktree failed"),
    });
  });

  test("throws when another worktree uses the branch", async () => {
    const sha = commitToOrigin({ "README.md": "hello\n" });
    await worktreeAt(sha);

    const removal = workspace().removeWorktree(
      FULL_NAME,
      join(folder, "runs", "gone"),
      "feature/afk-1",
    );

    expect(await rejection(removal)).toMatchObject({
      message: expect.stringContaining("git branch failed"),
    });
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

// origin に、ブランチを `sha` で作る(あれば動かす)。
function branchOnOrigin(branch: string, sha: string): void {
  gitOk([`--git-dir=${origin}`, "update-ref", `refs/heads/${branch}`, sha]);
}

// どのコミットの子孫でもない、新しいコミットを origin に足し、その SHA を返す。
function unrelatedCommitOnOrigin(): string {
  const tree = gitOk([
    `--git-dir=${origin}`,
    "rev-parse",
    "trunk^{tree}",
  ]).trim();
  return gitOk([
    `--git-dir=${origin}`,
    "commit-tree",
    tree,
    "-m",
    "unrelated",
  ]).trim();
}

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

    expect(await workspace().branchHead(path, "feature/afk-1")).toBe(head);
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

    expect(await workspace().branchHead(path, "feature/afk-1")).toBe(head);
  });

  test("creates a worktree for a branch that the clone does not have", async () => {
    const { head, path } = await onPullRequestBranch();
    await workspace().removeWorktree(FULL_NAME, path, "feature/afk-1");

    await workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head);

    expect(await workspace().currentBranch(path)).toBe("feature/afk-1");
  });

  test("throws when another worktree uses the branch", async () => {
    const { head, path } = await onPullRequestBranch();
    const other = join(folder, "other-worktree");
    rmSync(path, { recursive: true, force: true });
    gitOk([
      `--git-dir=${join(repos, "acme", "blog.git")}`,
      "worktree",
      "add",
      "--quiet",
      "--force",
      other,
      "feature/afk-1",
    ]);

    expect(
      await rejection(
        workspace().restoreWorktree(FULL_NAME, path, "feature/afk-1", head),
      ),
    ).toMatchObject({
      message: expect.stringContaining("git worktree failed"),
    });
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

describe("the lock of a clone", () => {
  const clone = () => join(repos, "acme", "blog.git");

  // 複製に対する、指定のサブコマンドの呼び出しを、`release` ができるまで止める偽の git の本文。
  // 止まった呼び出しごとに、`held` に1行を書く。
  function holdingCallsTo(subcommand: string): string {
    return [
      `case "$*" in *"--git-dir=${clone()} "*" ${subcommand} "*)`,
      `  echo held >> "${folder}/held"`,
      "  n=0",
      `  while [ ! -f "${folder}/release" ] && [ $n -lt 200 ]; do sleep 0.05; n=$((n+1)); done;;`,
      "esac",
    ].join("\n");
  }

  // `subcommand` の `n` 回目の呼び出しだけが失敗する、偽の git の本文。
  function failingNthCall(subcommand: string, n: number): string {
    return [
      `count=$(grep -c " ${subcommand} " "${folder}/calls")`,
      'for arg; do if [ "$arg" = ' +
        subcommand +
        ` ] && [ "$count" = ${n} ]; then`,
      "echo 'fake failure' >&2; exit 1",
      "fi; done",
    ].join("\n");
  }

  function heldCount(): number {
    return existsSync(join(folder, "held"))
      ? readFileSync(join(folder, "held"), "utf8").split("\n").length - 1
      : 0;
  }

  async function untilHeld(count: number): Promise<void> {
    for (let i = 0; i < 200 && heldCount() < count; i++) await Bun.sleep(25);
  }

  function release(): void {
    writeFileSync(join(folder, "release"), "");
  }

  // 2つの呼び出しを同時に始め、1つ目が止まった後も、2つ目が進まないことを見てから、止めを解く。
  // 止まった呼び出しの数(錠があれば1)と、2つの答えを返す。
  async function racing<A, B>(
    first: () => Promise<A>,
    second: () => Promise<B>,
  ): Promise<{ held: number; answers: [A, B] }> {
    const pending = Promise.all([first(), second()]);
    await untilHeld(1);
    await Bun.sleep(400);
    const held = heldCount();
    release();
    return { held, answers: await pending };
  }

  describe("first clone", () => {
    test("clones the same repository at once without a failure", async () => {
      commitToOrigin({ "README.md": "hello\n" });
      const git = workspace();

      const results = await Promise.all([
        git.sync(FULL_NAME),
        git.sync(FULL_NAME),
      ]);

      expect(results.map((result) => result.ok)).toEqual([true, true]);
    });

    test("leaves no half-written clone after cloning at once", async () => {
      commitToOrigin({ "README.md": "hello\n" });
      const git = workspace();

      await Promise.all([git.sync(FULL_NAME), git.sync(FULL_NAME)]);

      expect(readdirSync(join(repos, "acme"))).toEqual(["blog.git"]);
    });

    test("drops its own copy when the clone exists by the time it is moved", async () => {
      // 複製の間に、別の呼び出しが、複製を置き終える。
      commitToOrigin({ "README.md": "hello\n" });
      const body = [
        'case " $* " in *" clone "*)',
        `  git init --quiet --bare "${clone()}";;`,
        "esac",
      ].join("\n");
      const git = workspace({ env: wrappedGitEnv(body) });

      const result = await git.sync(FULL_NAME);

      expect([result.ok, readdirSync(join(repos, "acme"))]).toEqual([
        true,
        ["blog.git"],
      ]);
    });

    test("removes the half-written clones left from before", async () => {
      commitToOrigin({ "README.md": "hello\n" });
      for (const name of [
        "blog.git.partial",
        "blog.git.partial-5b0a1f0e-2d52-4d0e-8f5a-0c0d6a8d4f10",
      ]) {
        mkdirSync(join(repos, "acme", name), { recursive: true });
      }

      await workspace().sync(FULL_NAME);

      expect(readdirSync(join(repos, "acme"))).toEqual(["blog.git"]);
    });

    test("keeps a folder whose name only looks like a half-written clone", async () => {
      commitToOrigin({ "README.md": "hello\n" });
      mkdirSync(join(repos, "acme", "blog.git.partial-notes"), {
        recursive: true,
      });

      await workspace().sync(FULL_NAME);

      expect(readdirSync(join(repos, "acme")).sort()).toEqual([
        "blog.git",
        "blog.git.partial-notes",
      ]);
    });

    test("removes its own copy when the clone fails", async () => {
      commitToOrigin({ "README.md": "hello\n" });
      mkdirSync(join(repos, "acme"), { recursive: true });
      const body = [
        "for last; do :; done",
        'case " $* " in *" clone "*) mkdir -p "$last"; echo fake >&2; exit 1;; esac',
      ].join("\n");
      const git = workspace({ env: wrappedGitEnv(body) });

      await git.sync(FULL_NAME);

      expect(readdirSync(join(repos, "acme"))).toEqual([]);
    });
  });

  describe("sync", () => {
    // 複製を作ってから origin を進め、複製の参照を書く呼び出しを止めて、2つの `sync` を重ねる。
    async function twoSyncs() {
      commitToOrigin({ "README.md": "hello\n" });
      await synced();
      commitToOrigin({ "README.md": "hello again\n" });
      const git = workspace({
        env: wrappedGitEnv(holdingCallsTo("update-ref")),
      });
      return racing(
        () => git.sync(FULL_NAME),
        () => git.sync(FULL_NAME),
      );
    }

    test("writes the refs of the clone one call at a time", async () => {
      const { held } = await twoSyncs();

      expect(held).toBe(1);
    });

    test("ends both calls with the same answer", async () => {
      const { answers } = await twoSyncs();

      expect(answers[0]).toEqual(answers[1]);
    });

    test("leaves the refs of origin in the clone", async () => {
      await twoSyncs();

      expect(trackedRefs().map((line) => line.split(" ")[1])).toEqual([
        "refs/remotes/origin/trunk",
      ]);
    });

    test("reports the failure of reading the refs of the clone before the write", async () => {
      commitToOrigin({ "README.md": "hello\n" });
      const git = workspace({
        env: wrappedGitEnv(failingNthCall("for-each-ref", 3)),
      });

      expect(await git.sync(FULL_NAME)).toEqual({
        ok: false,
        detail: "git for-each-ref failed: fake failure",
      });
    });
  });

  describe("worktrees", () => {
    const other = () => join(folder, "runs", "other", "worktree");

    // 複製して、worktree を1つ作る。
    async function withOneWorktree() {
      const sha = commitToOrigin({ "README.md": "hello\n" });
      const path = await worktreeAt(sha, "feature/afk-1");
      return { sha, path };
    }

    test("adds and removes worktrees one call at a time", async () => {
      const { sha, path } = await withOneWorktree();
      const git = workspace({
        env: wrappedGitEnv(holdingCallsTo("worktree")),
      });

      const { held } = await racing(
        () => git.createWorktree(FULL_NAME, other(), "feature/afk-2", sha),
        () => git.removeWorktree(FULL_NAME, path, "feature/afk-1"),
      );

      expect(held).toBe(1);
    });

    test("finishes both an add and a remove that were asked at once", async () => {
      const { sha, path } = await withOneWorktree();
      const git = workspace({
        env: wrappedGitEnv(holdingCallsTo("worktree")),
      });

      await racing(
        () => git.createWorktree(FULL_NAME, other(), "feature/afk-2", sha),
        () => git.removeWorktree(FULL_NAME, path, "feature/afk-1"),
      );

      expect([existsSync(path), existsSync(join(other(), ".git"))]).toEqual([
        false,
        true,
      ]);
    });

    test("restores and removes worktrees one call at a time", async () => {
      const { sha, path } = await withOneWorktree();
      const git = workspace({
        env: wrappedGitEnv(holdingCallsTo("worktree")),
      });

      const { held } = await racing(
        () => git.restoreWorktree(FULL_NAME, other(), "feature/afk-2", sha),
        () => git.removeWorktree(FULL_NAME, path, "feature/afk-1"),
      );

      expect(held).toBe(1);
    });

    test("does not make the worktrees of another clone wait", async () => {
      const { sha } = await withOneWorktree();
      const git = workspace({
        env: wrappedGitEnv(holdingCallsTo("worktree")),
      });
      const holder = git.createWorktree(
        FULL_NAME,
        other(),
        "feature/afk-2",
        sha,
      );
      await untilHeld(1);

      // 別の複製の worktree の片付けは、錠を待たずに終わる。
      const finished = await git.removeWorktree(
        "acme/other",
        join(folder, "none"),
        null,
      );

      release();
      await holder;
      expect(finished).toBeUndefined();
    });

    test("lets the next call take the lock after a call that threw", async () => {
      const { sha, path } = await withOneWorktree();
      const git = workspace({
        env: wrappedGitEnv(failingNthCall("worktree", 1)),
      });
      const failed = rejection(
        git.removeWorktree(FULL_NAME, path, "feature/afk-1"),
      );

      const next = git.createWorktree(FULL_NAME, other(), "feature/afk-2", sha);

      expect([await failed, await next]).toEqual([
        new Error("git worktree failed: fake failure"),
        true,
      ]);
    });
  });
});
