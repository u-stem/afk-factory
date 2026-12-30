// レビューに渡すフォルダとパッチと、指示文を作るコミットの木を、一時フォルダに用意する。

import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";

import { ISOLATED_GIT_ENV } from "@/server/infrastructure/git/isolated-view";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

import type { Problem } from "./problems";

// この道具のフォルダ。問題集に答えがあるので、レビューには見せない。
const BENCH_FOLDER = "tools/review-bench";

const COMMAND_TIMEOUT_MS = 2 * 60_000;

/** 用意に使うもの。 */
export type PrepareContext = {
  /** 問題と指示文のコミットを持つリポジトリの直下。 */
  readonly root: string;
  /** 用意したものを置く一時フォルダ。消すのは、呼ぶ側である。 */
  readonly folder: string;
  readonly registry: ProcessRegistry;
};

async function run(
  { root, registry }: PrepareContext,
  argv: readonly string[],
): Promise<string> {
  const result = await runCommandResult(argv, {
    cwd: root,
    // 利用者とシステムの設定と属性を読ませない。差分の形が変わったり、ファイルが欠けたりするため。
    env: childEnv(process.env, ISOLATED_GIT_ENV),
    timeoutMs: COMMAND_TIMEOUT_MS,
    registry,
  });
  if (typeof result === "string") {
    throw new Error(`${argv.join(" ")}: ${result}`);
  }
  if (result.exitCode !== 0) {
    throw new Error(`${argv.join(" ")} failed: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

function git(
  context: PrepareContext,
  args: readonly string[],
): Promise<string> {
  return run(context, ["git", "-c", "core.attributesFile=/dev/null", ...args]);
}

/**
 * コミットを、40桁の SHA にする。
 *
 * @param context 用意に使うもの。
 * @param commit コミットを指す名前。
 * @throws 履歴に、そのコミットがないとき。
 */
export async function resolveCommit(
  context: PrepareContext,
  commit: string,
): Promise<string> {
  try {
    return (
      await git(context, [
        "rev-parse",
        "--verify",
        "--end-of-options",
        `${commit}^{commit}`,
      ])
    ).trim();
  } catch (error) {
    throw new Error(`The commit is not in the history: ${commit}`, {
      cause: error,
    });
  }
}

// コミットの中身だけを、新しいフォルダに取り出す。`.git` は入らない。
async function extract(
  context: PrepareContext,
  commit: string,
  tree: string,
): Promise<void> {
  const archive = `${tree}.tar`;
  mkdirSync(tree);
  await git(context, ["archive", "--format=tar", "-o", archive, commit]);
  await run(context, ["tar", "-xf", archive, "-C", tree]);
  rmSync(archive);
}

/** 1つの問題の、レビューに渡すもの。 */
export type PreparedProblem = {
  readonly problem: Problem;
  /** 欠陥を含むコミットの中身だけを持つ、作業のフォルダ。 */
  readonly cwd: string;
  /** 変更のパッチ。作業のフォルダの外にある。 */
  readonly patchPath: string;
};

/**
 * 問題の作業のフォルダと、パッチを作る。
 *
 * パッチの形は、本番の `src/server/infrastructure/git/git-workspace.ts` の `writeTextDiff` と揃える。
 * 見えない文字は、印に置き換えない。比べるのは指示の文で、見えない文字の扱いではないため。
 *
 * @param context 用意に使うもの。
 * @param problem 用意する問題。
 * @throws コミットが履歴にないとき。
 */
export async function prepareProblem(
  context: PrepareContext,
  problem: Problem,
): Promise<PreparedProblem> {
  const [base, head] = await Promise.all([
    resolveCommit(context, problem.base),
    resolveCommit(context, problem.head),
  ]);
  // 40桁を書かない。頼む文が、場所とは別に、コミットを伝えているかを確かめるため。
  const cwd = join(context.folder, `review-${head.slice(0, 12)}`);
  const patchPath = `${cwd}.patch`;
  await extract(context, head, cwd);
  rmSync(join(cwd, BENCH_FOLDER), { recursive: true, force: true });
  await git(context, [
    "diff",
    "--no-color",
    "--no-renames",
    "--no-ext-diff",
    "--no-textconv",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    `--output=${patchPath}`,
    base,
    head,
    "--",
    ".",
    `:(exclude)${BENCH_FOLDER}`,
  ]);
  return { problem, cwd, patchPath };
}

/**
 * 指示文を作るコミットの木を取り出し、依存をリンクする。
 *
 * @param context 用意に使うもの。
 * @param commit 取り出すコミット。
 * @param nodeModules リンクの先の `node_modules`。
 * @returns 木の直下。
 */
export async function preparePromptTree(
  context: PrepareContext,
  commit: string,
  nodeModules: string,
): Promise<string> {
  const tree = join(context.folder, "prompts");
  await extract(context, commit, tree);
  symlinkSync(nodeModules, join(tree, "node_modules"));
  return tree;
}
