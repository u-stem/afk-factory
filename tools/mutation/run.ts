// 対象を選び、Stryker を流し、変えた行の変異から、型検査が捕まえる生き残りを除いて、報告を書く。

import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { changedLinesOf } from "@/server/domain/changed-lines";
import { ISOLATED_GIT_ENV } from "@/server/infrastructure/git/isolated-view";

import { excludeCaught, survivorsOf } from "./exclude";
import { stopTree, watchDescendants } from "./processes";
import {
  emptyReport,
  type MutationReport,
  narrowReport,
  parseReport,
} from "./report";
import type { StartStryker } from "./stryker";
import { selectTargets, type Targets } from "./targets";
import { prepareChecks, type StartTypecheck } from "./typecheck";

/**
 * 差分を読む `git diff` の引数。
 *
 * ファクトリーが変えた行を求めるときの、`src/server/infrastructure/git/git-workspace.ts` の `textDiff` と同じにする。
 * 揃っていることは、`run.medium.test.ts` が確かめる。
 */
export const DIFF_OPTIONS = [
  "--no-color",
  "--no-renames",
  "--no-textconv",
  "--no-ext-diff",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "--ignore-submodules=none",
  "-O/dev/null",
  "--no-relative",
];

/** `runMutation` に渡すもの。 */
export type MutationRunOptions = {
  /** 流す木の直下。 */
  readonly root: string;
  /** 変更を比べる起点のコミット。 */
  readonly base: string;
  /** 報告を書く場所。 */
  readonly reportPath: string;
  /**
   * 全体を打ち切るまでの長さ。ミリ秒。
   *
   * Stryker の途中で過ぎたら、報告を書かずに片づけて終わる。型検査の途中で過ぎたら、確かめていない生き残りを残して、報告を書く。
   */
  readonly timeoutMs: number;
  /** 中断を伝える。届いたら、どの段でも、報告を書かずに片づけて終わる。 */
  readonly signal: AbortSignal;
  readonly startStryker: StartStryker;
  readonly startTypecheck: StartTypecheck;
};

async function git(
  root: string,
  args: readonly string[],
  env: Readonly<Record<string, string>> = {},
): Promise<string> {
  const child = Bun.spawn(["git", ...args], {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  const output = await new Response(child.stdout).text();
  if ((await child.exited) !== 0)
    throw new Error(`git ${args.join(" ")} failed.`);
  return output;
}

// 差分と型検査の写しは、ファクトリーの `textDiff` と同じく、利用者とシステムの設定と属性を読ませずに読む。
// `* -diff` などで差分の中身が省かれると、対象の行がないとみなしてしまうため。写しのファイルも、属性で欠けうるため。
// `git status` には使わない。利用者の無視の設定が外れ、無視したファイルまで、コミットしていない変更に数えるため。
function isolatedGit(root: string, args: readonly string[]): Promise<string> {
  return git(
    root,
    ["-c", "core.attributesFile=/dev/null", ...args],
    ISOLATED_GIT_ENV,
  );
}

function splitNul(output: string): string[] {
  return output.split("\0").filter((path) => path !== "");
}

async function readTargets(root: string, base: string): Promise<Targets> {
  const from = (
    await git(root, [
      "rev-parse",
      "--verify",
      "--end-of-options",
      `${base}^{commit}`,
    ])
  ).trim();
  const [diff, changed, files] = await Promise.all([
    isolatedGit(root, ["diff", ...DIFF_OPTIONS, from, "HEAD", "--"]),
    isolatedGit(root, [
      "diff",
      "--name-only",
      "--diff-filter=d",
      "--no-renames",
      "--no-relative",
      "-z",
      from,
      "HEAD",
      "--",
    ]),
    git(root, ["ls-tree", "-r", "-z", "--name-only", "--full-tree", "HEAD"]),
  ]);
  return selectTargets(
    changedLinesOf(diff),
    splitNul(changed),
    new Set(splitNul(files)),
  );
}

// 届いていれば、すぐに終わる。
function aborted(signal: AbortSignal): Promise<"aborted"> {
  return new Promise((resolve) => {
    const done = () => resolve("aborted");
    if (signal.aborted) done();
    else signal.addEventListener("abort", done, { once: true });
  });
}

// 一時フォルダを渡して動かす。どう終わっても、フォルダを消す。
async function inWorkDir<T>(
  action: (workDir: string) => Promise<T>,
): Promise<T> {
  const workDir = mkdtempSync(join(realpathSync(tmpdir()), "afk-mutation-"));
  try {
    return await action(workDir);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

// Stryker を流し、報告を読む。どう終わっても、子孫と一時フォルダを残さない。
function mutate(
  { root, startStryker }: MutationRunOptions,
  targets: Targets,
  signal: AbortSignal,
): Promise<MutationReport> {
  return inWorkDir(async (workDir) => {
    const { child, reportPath } = startStryker({ root, workDir, targets });
    const watch = watchDescendants(child.pid);
    let outcome: number | "aborted";
    try {
      outcome = await Promise.race([child.exited, aborted(signal)]);
    } finally {
      await stopTree(child, watch);
    }
    if (outcome === "aborted" || signal.aborted) {
      throw new Error("Stopped before Stryker finished. No report is written.");
    }
    if (outcome !== 0) {
      throw new Error(
        `Stryker failed with exit code ${outcome}. No report is written.`,
      );
    }
    return parseReport(await Bun.file(reportPath).text());
  });
}

// 型検査が捕まえる生き残りを除く。用意に失敗しても、Stryker の結果は使えるので、除かずに返す。
async function dropCaught(
  { root, startTypecheck }: MutationRunOptions,
  report: MutationReport,
  signal: AbortSignal,
): Promise<MutationReport> {
  if (survivorsOf(report).length === 0) return report;
  try {
    return await inWorkDir(async (workDir) => {
      const archive = join(workDir, "head.tar");
      await isolatedGit(root, [
        "archive",
        "--format=tar",
        "-o",
        archive,
        "HEAD",
      ]);
      const checks = await prepareChecks({
        root,
        archive,
        workDir,
        start: startTypecheck,
        signal,
      });
      if (checks.length === 0 && !signal.aborted) {
        console.error("The type check fails without any mutant.");
      }
      const result = await excludeCaught(report, checks, signal);
      console.log(
        `Dropped ${result.excluded} mutants that the type check catches.`,
      );
      if (result.unchecked > 0) {
        console.error(
          `Kept ${result.unchecked} surviving mutants without a type check.`,
        );
      }
      return result.report;
    });
  } catch (error) {
    console.error("The type check could not run. Kept all mutants.", error);
    return report;
  }
}

/**
 * 変えた `src/server/` の行に変異をかけ、型検査が捕まえる生き残りを除いて、報告を書く。
 *
 * @param options 流す木、起点、報告の場所、締め切り、中断、Stryker と型検査の起こし方。
 * @throws 報告を書けないとき(コミットしていない変更がある、テストがない、Stryker が失敗した、途中で止められた)。
 */
export async function runMutation(options: MutationRunOptions): Promise<void> {
  const { root, base, reportPath } = options;
  const signal = AbortSignal.any([
    options.signal,
    AbortSignal.timeout(Math.max(0, options.timeoutMs)),
  ]);
  const status = await git(root, [
    "status",
    "--porcelain",
    "--untracked-files=normal",
  ]);
  if (status !== "") {
    // 変異は作業のフォルダのファイルにかけるので、コミットの差分の行とずれる。
    throw new Error(`Commit or remove these changes first:\n${status}`);
  }
  const targets = await readTargets(root, base);
  if (targets.lines.size === 0) {
    await Bun.write(reportPath, JSON.stringify(emptyReport()));
    console.log("No changed lines to mutate.");
    return;
  }
  if (targets.testFiles.length === 0) {
    throw new Error(
      `No tests found for the changed files. No report is written:\n${[...targets.lines.keys()].join("\n")}`,
    );
  }
  const report = await dropCaught(
    options,
    narrowReport(await mutate(options, targets, signal), targets.lines),
    signal,
  );
  // 締め切りと違い、中断では報告を書かない。
  if (options.signal.aborted) {
    throw new Error("Interrupted. No report is written.");
  }
  await Bun.write(reportPath, JSON.stringify(report));
  const mutants = Object.values(report.files).flatMap((file) => file.mutants);
  console.log(`Wrote ${mutants.length} mutants on the changed lines.`);
}
