import { afterEach, beforeEach, expect } from "bun:test";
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

import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";

import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";
import {
  commitIndex,
  runTestGit,
  type Snapshots,
  testGitEnv as gitEnvOf,
  useSnapshots,
} from "@/server/infrastructure/git/test-git.test-support";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";

// `GitWorkspace` の試験(`git-workspace-*.medium.test.ts`)が共有する、作業の場所と origin を作る道具。
// 試験のファイルは、先頭で `useScratch` を呼び、使い捨ての場所を作って消す。
// `let` の値は、ES モジュールの生きた束縛なので、読み込む側から、そのつどの値が見える。

// テストの上限。git はすぐ終わるが、負荷の高い CI でも間に合う長さにする。
export const TIMEOUT_MS = 10_000;

export const FULL_NAME = "acme/blog";

// 木の項目の、blob の ID の形。
export const OID = expect.stringMatching(/^[0-9a-f]{40}$/);

export let folder: string;
export let home: string;
export let origin: string;
export let seed: string;
export let repos: string;

// 同じ準備を2回目から写しで済ませるための、写しの置き場。
// `commits` は、最初のコミットを足した後の origin と作業のフォルダ。`clones` は、ファクトリーが `sync` で作った複製。
let commits: Snapshots<string>;
let clones: Snapshots<string>;

/**
 * 試験のたびに、使い捨ての作業の場所と、空の origin を作り、終わったら消す。試験のファイルが、先頭で1回呼ぶ。
 */
export function useScratch(): void {
  commits = useSnapshots<string>();
  clones = useSnapshots<string>();

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "git-workspace-"));
    home = join(folder, "home");
    origin = join(folder, "origin.git");
    seed = join(folder, "seed");
    repos = join(folder, "repos");
    mkdirSync(home);
    if (commits.restore("empty", folder) !== undefined) return;
    mkdirSync(seed);
    gitOk([
      "init",
      "--quiet",
      "--bare",
      "--object-format=sha1",
      "--initial-branch=trunk",
      origin,
    ]);
    commits.take("empty", folder, ["origin.git", "seed"], "");
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });
}

export function testGitEnv(): Record<string, string> {
  return gitEnvOf(home);
}

// テストのリポジトリの準備と確かめのために git を動かし、標準出力を返す。失敗したら、テストを止める。
export function gitOk(
  args: readonly string[],
  cwd = folder,
  stdin?: string,
  env: Readonly<Record<string, string>> = {},
): string {
  return runTestGit(args, { cwd, env: { ...testGitEnv(), ...env }, stdin });
}

// origin に、`files` の変更を1つのコミットにして足し、その SHA を返す。中身が null のファイルは消す。
// push を使わず、bare の origin に作業のフォルダを指定して直接コミットする。
// 作ったばかりの origin への同じコミットは、2回目から写しで済ませる。
export function commitToOrigin(
  files: Readonly<Record<string, string | null>>,
  message = "change",
): string {
  const key = untouchedOrigin()
    ? JSON.stringify([
        readFileSync(join(origin, "config"), "utf8"),
        readFileSync(join(origin, "HEAD"), "utf8"),
        files,
        message,
      ])
    : undefined;
  const copied = key === undefined ? undefined : commits.restore(key, folder);
  if (copied !== undefined) return copied;
  for (const [path, content] of Object.entries(files)) {
    const target = join(seed, path);
    if (content === null) {
      rmSync(target);
    } else {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
  }
  const sha = commitSeed(message);
  if (key !== undefined) {
    commits.take(key, folder, ["origin.git", "seed"], sha);
  }
  return sha;
}

// 作業のフォルダの今の中身と索引を、origin の1つのコミットにして、その SHA を返す。
function commitSeed(message: string): string {
  const at = [`--git-dir=${origin}`, `--work-tree=${seed}`];
  gitOk([...at, "add", "--all"]);
  return commitIndex((args) => gitOk([...at, ...args]), ["--message", message]);
}

// 参照をファイルで読めるか。reftable の形式では、参照の違いを見分けられないので、写しを使わない。
function hasRefFiles(): boolean {
  return !existsSync(join(origin, "reftable"));
}

// origin に参照も索引もなく、作業のフォルダも空か。
function untouchedOrigin(): boolean {
  return (
    hasRefFiles() &&
    readdirSync(seed).length === 0 &&
    !existsSync(join(origin, "index")) &&
    originRefs().length === 0
  );
}

// origin の参照のファイルと、その中身。同じなら、複製が受け取るものも同じである。
function originRefs(): string[] {
  const files = readdirSync(join(origin, "refs"), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
  const packed = join(origin, "packed-refs");
  return [...files, ...(existsSync(packed) ? [packed] : [])]
    .sort()
    .map(
      (path) => `${path.slice(origin.length)} ${readFileSync(path, "utf8")}`,
    );
}

// ファクトリーの git に渡す、サーバーの環境。HOME を一時フォルダにして、利用者の git の設定を読ませない。
function serverEnv(): Record<string, string> {
  return { PATH: process.env.PATH ?? "", HOME: home };
}

export function workspace(
  options: {
    env?: Record<string, string>;
    cloneUrl?: (fullName: string) => string;
    registry?: ProcessRegistry;
    stallSeconds?: number;
    cloneStallSeconds?: number;
    lsRemoteTimeoutMs?: number;
    timeoutMs?: number;
  } = {},
): ReturnType<typeof createGitWorkspace> {
  const { env, cloneUrl, ...rest } = options;
  return createGitWorkspace({
    reposDir: repos,
    env: env ?? serverEnv(),
    timeoutMs: TIMEOUT_MS,
    cloneUrl: cloneUrl ?? (() => pathToFileURL(origin).href),
    ...rest,
  });
}

// 本物の git の前に置く、偽の git。呼ばれた引数と環境を記録し、`body` を実行してから本物の git に渡す。
// 記録は、呼び出しごとに `ARGS <引数>`、`env` の出力、`--end--` の行を並べる。
export function wrappedGitEnv(body = ""): Record<string, string> {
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
export function failing(subcommand: string): string {
  return [
    'for arg; do if [ "$arg" = ' + subcommand + " ]; then",
    "echo 'fake failure' >&2; exit 1",
    "fi; done",
  ].join("\n");
}

export function callsTo(subcommand: string): string[] {
  return readFileSync(join(folder, "calls"), "utf8")
    .split("\n")
    .filter((call) => call.split(" ").includes(subcommand));
}

// 偽の git が記録した、呼び出しごとの引数と環境。
export function recordedCalls(): {
  args: string[];
  env: Map<string, string>;
}[] {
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
export function envSeenBy(
  subcommand: string,
  name: string,
): string | undefined {
  return recordedCalls()
    .find((call) => call.args.includes(subcommand))
    ?.env.get(name);
}

// git の見つからない PATH の環境。
export function envWithoutGit(): Record<string, string> {
  const empty = join(folder, "empty-bin");
  mkdirSync(empty, { recursive: true });
  return { PATH: empty, HOME: home };
}

// 複製を最新にして、既定のブランチの SHA を返す。`sync` そのものを確かめる試験では、使わない。
// 何も渡さない最初の複製は、origin の参照が同じなら、2回目から写しで済ませる。
// 利用者の git の設定があるときは、複製の作られ方が変わりうるので、写さない。
export async function synced(git?: GitWorkspace): Promise<string> {
  const key =
    git === undefined &&
    hasRefFiles() &&
    !existsSync(cloneDir()) &&
    !existsSync(join(home, ".gitconfig"))
      ? JSON.stringify([
          readFileSync(join(origin, "config"), "utf8"),
          readFileSync(join(origin, "HEAD"), "utf8"),
          originRefs(),
        ])
      : undefined;
  const copied =
    key === undefined
      ? undefined
      : clones.restore(key, folder, ["repos/acme/blog.git/config"]);
  if (copied !== undefined) return copied;
  const result = await (git ?? workspace()).sync(FULL_NAME);
  if (!result.ok) throw new Error(result.detail);
  if (key !== undefined) clones.take(key, folder, ["repos"], result.sha);
  return result.sha;
}

export function cloneDir(): string {
  return join(repos, "acme", "blog.git");
}

// 複製して、`sha` から worktree を作り、そのパスを返す。
export async function worktreeAt(
  sha: string,
  branch = "feature/afk-1",
  git?: GitWorkspace,
): Promise<string> {
  await synced(git);
  const path = join(folder, "runs", branch.replaceAll("/", "-"), "worktree");
  const made = await (git ?? workspace()).createWorktree(
    FULL_NAME,
    path,
    branch,
    sha,
  );
  if (!made) {
    throw new Error("could not create the worktree");
  }
  return path;
}

// エージェントの代わりに、worktree でコミットする。
export function commitIn(
  worktree: string,
  files: Readonly<Record<string, string>>,
  message: string,
): string {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(worktree, path)), { recursive: true });
    writeFileSync(join(worktree, path), content);
  }
  gitOk(["add", "--all"], worktree);
  return commitIndex((args) => gitOk(args, worktree), ["--message", message]);
}

// ファクトリーと同じ入口で、worktree のコミットを、共有の複製に取り込む。
export async function takenIn(
  worktree: string,
  branch = "feature/afk-1",
): Promise<void> {
  await workspace().branchHead(FULL_NAME, worktree, branch);
}

// 前の版と同じ形で、共有の複製に worktree とブランチを作り、そのパスを返す。
export async function oldWorktreeAt(
  sha: string,
  branch = "feature/afk-1",
): Promise<string> {
  await synced();
  const path = join(folder, "runs", branch.replaceAll("/", "-"), "worktree");
  gitOk([
    `--git-dir=${cloneDir()}`,
    "worktree",
    "add",
    "--quiet",
    "-b",
    branch,
    "--",
    path,
    sha,
  ]);
  return path;
}

// 約束が投げた値を返す。投げなければ undefined。
export async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

// 複製の `refs/remotes/origin/` の参照を、`<sha> <名前>` の行で返す。
export function trackedRefs(): string[] {
  return gitOk([
    `--git-dir=${cloneDir()}`,
    "for-each-ref",
    "--format=%(objectname) %(refname)",
    "refs/remotes/origin/",
  ])
    .trim()
    .split("\n")
    .filter((line) => line !== "");
}

export function branchExists(branch: string): boolean {
  return (
    gitOk([`--git-dir=${cloneDir()}`, "branch", "--list", branch]).trim() !== ""
  );
}

// origin に、ブランチを `sha` で作る(あれば動かす)。
export function branchOnOrigin(branch: string, sha: string): void {
  gitOk([`--git-dir=${origin}`, "update-ref", `refs/heads/${branch}`, sha]);
}

// どのコミットの子孫でもない、新しいコミットを origin に足し、その SHA を返す。
export function unrelatedCommitOnOrigin(): string {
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
