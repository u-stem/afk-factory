// 対象を選び、Stryker を流し、変えた行の変異だけの報告を書く。

import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { changedLinesOf } from "@/server/domain/changed-lines";
import { ISOLATED_GIT_ENV } from "@/server/infrastructure/git/isolated-view";

import { watchDescendants } from "./processes";
import {
  emptyReport,
  type MutationReport,
  narrowReport,
  parseReport,
} from "./report";
import type { StartStryker } from "./stryker";
import { selectTargets, type Targets } from "./targets";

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
  /** Stryker を打ち切るまでの長さ。ミリ秒。過ぎたら、報告を書かずに片づけて終わる。 */
  readonly timeoutMs: number;
  /** 中断を伝える。届いたら、締め切りと同じに終わる。 */
  readonly signal: AbortSignal;
  readonly startStryker: StartStryker;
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

// 差分は、ファクトリーの `textDiff` と同じく、利用者とシステムの設定と属性を読ませずに読む。
// `* -diff` などで中身が省かれると、対象の行がないとみなしてしまうため。
// `git status` には使わない。利用者の無視の設定が外れ、無視したファイルまで、コミットしていない変更に数えるため。
function gitDiff(root: string, args: readonly string[]): Promise<string> {
  return git(
    root,
    ["-c", "core.attributesFile=/dev/null", "diff", ...args],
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
    gitDiff(root, [...DIFF_OPTIONS, from, "HEAD", "--"]),
    gitDiff(root, [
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

// Stryker を流し、報告を読む。どう終わっても、子孫と一時フォルダを残さない。
async function mutate(
  { root, startStryker }: MutationRunOptions,
  targets: Targets,
  signal: AbortSignal,
): Promise<MutationReport> {
  const workDir = mkdtempSync(join(realpathSync(tmpdir()), "afk-mutation-"));
  try {
    const { child, reportPath } = startStryker({ root, workDir, targets });
    const watch = watchDescendants(child.pid);
    let outcome: number | "aborted";
    try {
      outcome = await Promise.race([child.exited, aborted(signal)]);
    } finally {
      if (!(await watch.stop())) {
        // `ps` を読めない環境でも、直の子だけは止める。
        child.kill("SIGKILL");
        console.error(
          "Some processes started by Stryker may still be running.",
        );
      }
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
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

/**
 * 変えた `src/server/` の行に変異をかけ、報告を書く。
 *
 * @param options 流す木、起点、報告の場所、締め切り、中断、Stryker の起こし方。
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
  const report = narrowReport(
    await mutate(options, targets, signal),
    targets.lines,
  );
  await Bun.write(reportPath, JSON.stringify(report));
  const mutants = Object.values(report.files).flatMap((file) => file.mutants);
  console.log(`Wrote ${mutants.length} mutants on the changed lines.`);
}
