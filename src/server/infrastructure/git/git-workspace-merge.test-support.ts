import { afterEach, beforeEach } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import type {
  GitWorkspace,
  MergeForResolution,
} from "@/server/application/ports/git-workspace";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";

// 衝突の解消の git の試験が共有する、作業の場所と履歴を作る道具。
// 試験のファイルは、先頭で `useScratch` を呼び、使い捨ての場所を作って消す。
// `let` の値は、ES モジュールの生きた束縛なので、読み込む側から、そのつどの値が見える。

const TIMEOUT_MS = 10_000;

export const FULL_NAME = "acme/blog";

export const MANY_LINES = Array.from(
  { length: 30 },
  (_, i) => `line ${i}\n`,
).join("");

// 利用者の git の名前。サーバーの HOME の設定に書く。
export const USER = { name: "Reviewer Name", email: "reviewer@example.com" };

export let folder: string;
export let home: string;
export let origin: string;
export let work: string;
export let repos: string;

/**
 * 試験のたびに、使い捨ての作業の場所を作り、終わったら消す。
 *
 * 試験のファイルが、先頭で1回呼ぶ。`beforeEach` と `afterEach` は、呼んだファイルだけに付く。
 * このファイルの先頭で付けると、最初に読み込んだ試験のファイルにしか付かない(モジュールは1回しか評価されない)。
 */
export function useScratch(): void {
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "git-workspace-merge-"));
    home = join(folder, "home");
    origin = join(folder, "origin.git");
    work = join(folder, "work");
    repos = join(folder, "repos");
    mkdirSync(home);
    mkdirSync(work);
    gitOk(["init", "--quiet", "--bare", "--initial-branch=trunk", origin]);
    gitOk(["init", "--quiet", "--initial-branch=trunk"], work);
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });
}

// テストの側で動かす git の環境。利用者の git の設定を読まず、書かない。
export function testGitEnv(): Record<string, string> {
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

export function gitOk(args: readonly string[], cwd = folder): string {
  const result = Bun.spawnSync(["git", ...args], { cwd, env: testGitEnv() });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  }
  return result.stdout.toString();
}

export function cloneDir(): string {
  return join(repos, "acme", "blog.git");
}

// 複製で git を動かす。複製の中のオブジェクトを読むためのもの。
export function inClone(...args: string[]): string {
  return gitOk([`--git-dir=${cloneDir()}`, ...args]);
}

// 作業のフォルダの、1段の変更。変えたら、索引まで済ませる。
export type Step = () => void;

export function put(path: string, content: string | Uint8Array): Step {
  return () => {
    const target = join(work, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    gitOk(["add", "--", path], work);
  };
}

export function drop(path: string): Step {
  return () => {
    gitOk(["rm", "--quiet", "--", path], work);
  };
}

export function move(from: string, to: string): Step {
  return () => {
    gitOk(["mv", from, to], work);
  };
}

export function link(path: string, target: string): Step {
  return () => {
    rmSync(join(work, path), { force: true });
    symlinkSync(target, join(work, path));
    gitOk(["add", "--", path], work);
  };
}

export function executable(path: string): Step {
  return () => {
    chmodSync(join(work, path), 0o755);
    gitOk(["add", "--", path], work);
  };
}

export function gitlink(path: string, sha: string): Step {
  return () => {
    gitOk(
      ["update-index", "--add", "--cacheinfo", `160000,${sha},${path}`],
      work,
    );
  };
}

export function commit(message: string, ...steps: Step[]): string {
  for (const step of steps) step();
  gitOk(["commit", "--quiet", "--allow-empty", "--message", message], work);
  return gitOk(["rev-parse", "HEAD"], work).trim();
}

/**
 * 既定のブランチ(`trunk`)とブランチ(`feature`)が、共通の祖先から分かれた履歴を作り、origin に送る。
 *
 * @returns 共通の祖先と、ブランチの先頭(`head`)と、既定のブランチの先頭(`target`)。
 */
export function diverge(steps: {
  readonly base: readonly Step[];
  readonly head: readonly Step[];
  readonly target: readonly Step[];
}) {
  const base = commit("base", ...steps.base);
  gitOk(["checkout", "--quiet", "-b", "feature"], work);
  const head = commit("head", ...steps.head);
  gitOk(["checkout", "--quiet", "trunk"], work);
  const target = commit("target", ...steps.target);
  gitOk(["push", "--quiet", origin, "trunk", "feature"], work);
  return { base, head, target };
}

export function serverEnv(): Record<string, string> {
  return { PATH: process.env.PATH ?? "", HOME: home };
}

export function workspace(
  env: Record<string, string> = serverEnv(),
): GitWorkspace {
  return createGitWorkspace({
    reposDir: repos,
    env,
    timeoutMs: TIMEOUT_MS,
    cloneUrl: () => pathToFileURL(origin).href,
  });
}

// 履歴を作り、複製を作って、衝突を調べる。
export async function mergeOf(
  steps: Parameters<typeof diverge>[0],
  git: GitWorkspace = workspace(),
): Promise<{ result: MergeForResolution; head: string; target: string }> {
  const { head, target } = diverge(steps);
  const synced = await git.sync(FULL_NAME);
  if (!synced.ok) throw new Error(synced.detail);
  return {
    result: await git.mergeForResolution(FULL_NAME, head, target),
    head,
    target,
  };
}

export const TEXT = "1\n2\n3\n";

export const EDIT_LEFT = put("a.txt", "1\nL\n3\n");
export const EDIT_RIGHT = put("a.txt", "1\nR\n3\n");

export async function messageOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

// `TMPDIR` を一時の置き場にして `run` を動かす。一時のリポジトリの片付けを、確かめるため。
export async function withTmpdir<T>(
  scratch: string,
  run: () => Promise<T>,
): Promise<T> {
  const original = process.env.TMPDIR;
  process.env.TMPDIR = scratch;
  try {
    return await run();
  } finally {
    if (original === undefined) Reflect.deleteProperty(process.env, "TMPDIR");
    else process.env.TMPDIR = original;
  }
}
