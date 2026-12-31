import {
  type ClosingDeps,
  readCommitClosingReferences,
} from "@/server/application/commit-closing-references";
import { readCiLinks } from "@/server/application/held-ci-files";
import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import type { Run } from "@/server/application/ports/run-repository";
import { readConfigText } from "@/server/application/read-config-text";
import type { RunWorkItemDeps } from "@/server/application/run-work-item-context";
import type { Workspace } from "@/server/application/run-work-item-flow";
import { ciFilePaths } from "@/server/application/run-work-item-publish";
import { MAX_FIXES } from "@/server/application/run-work-item-verify";
import { scanContents } from "@/server/application/scan-contents";
import { scanTestFiles } from "@/server/application/scan-test-files";
import { FIX_LIMITS } from "@/server/domain/fix-limits";
import {
  INPUT_REQUEST_LIMITS,
  type InputRequestFacts,
} from "@/server/domain/input-request";
import { reviewFlags } from "@/server/domain/review-flags";
import type { FailureKind } from "@/server/domain/run";
import { toSingleLine } from "@/server/domain/untrusted-text";

type TreeDiff = Awaited<ReturnType<GitWorkspace["treeDiff"]>>;

/** 事実を集めるのに使う git と、設定の文面を読む関数と、元の Issue を読む保存先。 */
type FactsDeps = {
  readonly git: Pick<
    GitWorkspace,
    | "branchHead"
    | "treeDiff"
    | "textDiff"
    | "changedPaths"
    | "readFile"
    | "listSymlinks"
    | "commitsBetween"
    | "readBlob"
  >;
  readonly logError: RunWorkItemDeps["logError"];
  readonly parseRepoConfig: RunWorkItemDeps["parseRepoConfig"];
} & Pick<ClosingDeps, "issues" | "splits" | "products">;

// 読めなかった欄は、止まりを妨げずに null にする。git の失敗は、止まった理由ではないため。
async function tryRead<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}

// パスの並びを、止まりに残す形にする。1行にして長さを切り、数は上限までにして、残りは数だけを持つ。
function limitedPaths(paths: readonly string[]): {
  readonly paths: readonly string[];
  readonly omitted: number;
} {
  return {
    paths: paths
      .slice(0, INPUT_REQUEST_LIMITS.paths)
      .map((path) => toSingleLine(path, INPUT_REQUEST_LIMITS.path)),
    omitted: Math.max(0, paths.length - INPUT_REQUEST_LIMITS.paths),
  };
}

// コミットした差分の、ファイル数と行数とパス。バイナリのファイルは、行を数えない。
function changesOf(diff: TreeDiff): NonNullable<InputRequestFacts["changes"]> {
  return {
    files: diff.length,
    additions: diff.reduce((sum, change) => sum + (change.added ?? 0), 0),
    deletions: diff.reduce((sum, change) => sum + (change.deleted ?? 0), 0),
    ...limitedPaths(diff.map((change) => change.path)),
  };
}

// 注意が必要な変更の印。設定は、止まりの実行が着手したコミットから読む。エージェントが書き換えた設定を、読まないため。
async function flagsOf(
  deps: FactsDeps,
  run: Run,
  productId: string | null,
  base: string,
  head: string,
  diff: TreeDiff,
): Promise<InputRequestFacts["reviewFlags"]> {
  return tryRead(async () => {
    const config = deps.parseRepoConfig(
      await readConfigText(deps.git, run.repository, base),
    );
    if (config.kind !== "present") return null;
    const links = await readCiLinks(deps.git, run.repository, base, base);
    const flags = reviewFlags(
      diff,
      config.config.protectedPaths,
      ciFilePaths(diff, links),
      await readCommitClosingReferences(deps, run, productId, base, head),
      await scanTestFiles(deps, run.repository, diff),
      await scanContents(
        deps,
        run.repository,
        { from: base, to: head },
        { changes: diff, counted: diff },
      ),
    );
    return flags.map((flag) => {
      const limited = limitedPaths(flag.paths);
      // 上限で省いた分は、数だけを、別の欄に残す。パスの並びには混ぜない。
      return {
        reason: flag.reason,
        paths: limited.paths,
        omitted: limited.omitted,
      };
    });
  });
}

/**
 * 止まった実行について、ファクトリーが確かめられる事実を集める。
 *
 * エージェントの言い分は集めない。数えた値と、git が答えた値だけを持つ。
 * 数と印は、コミットした差分(着手のコミットからブランチの先頭まで)から作る。コミットしていない変更は、パスだけを別の欄に持つ。
 * 読めなかった欄は null にして、残りは集める。git が投げても、止まりを作れるようにするため。
 * 注意が必要な変更の印は、着手のコミットの設定の `protectedPaths` と、CI のファイルと、コミットのメッセージの閉じる語から決める(公開のときと同じ決め方)。
 * 印の範囲は、止まった実行の、範囲の起点(`workspace.base`)から先頭までである。変わったファイルの範囲と同じである。
 * 人が補足を渡して続けた実行は、前の実行のコミットを範囲に含めないことがある。PR ぜんたいの範囲は、公開のときに読み直す(`publish`)。ここでは、この実行が足した変更だけを見せる。
 * 印に当たるパスと参照が、上限(`INPUT_REQUEST_LIMITS.paths`)を超えたら、省いた数を、印ごとの `omitted` に残す。パスの並びには混ぜない。
 *
 * @param deps git と、設定の文面を読む関数と、元の Issue を読む保存先。
 * @param run 止まったときの実行の行。段階、直した回数、動いた時間、費用、通らなかった検証の名前を読む。
 * @param workspace 作業のフォルダと、範囲の起点(着手のコミット)。
 * @param kind 止まった理由。通らなかった検証の名前は、検証が通らなかったときだけ残す。
 * @param productId タスクが今使うプロダクトの ID。決まっていなければ null。元の Issue を、PR を作るリポジトリの Issue と見分けるために使う。
 * @param budget 実行が数えた、1回の実行の金額の上限(米ドル。実行を始めたときに読んだ値で、プロダクトが上書きしていれば、その値)と、残りの金額が足りず直しを始めなかったか。上限は設定とプロダクトの上書きで変わるので、実行の行ではなく、止まりに残す。
 * @returns 事実。
 */
export async function gatherFacts(
  deps: FactsDeps,
  run: Run,
  workspace: NonNullable<Workspace>,
  kind: FailureKind,
  productId: string | null,
  budget: {
    readonly budgetUsd: number;
    readonly fixNotStarted: boolean;
  },
): Promise<InputRequestFacts> {
  const { git } = deps;
  const headSha =
    (await tryRead(() =>
      git.branchHead(run.repository, workspace.worktree, run.branch),
    )) ?? null;
  const diff =
    headSha === null
      ? null
      : await tryRead(() =>
          git.treeDiff(run.repository, workspace.base, headSha),
        );
  const uncommittedPaths = await tryRead(() =>
    git.changedPaths(workspace.worktree),
  );
  return {
    failedCheck: kind === "checks_failed" ? run.failedCheck : null,
    fixCount: run.fixCount,
    fixLimit: MAX_FIXES,
    activeMs: run.activeMs,
    costUsd: run.costUsd,
    budgetUsd: budget.budgetUsd,
    budgetLow: budget.budgetUsd - run.costUsd < FIX_LIMITS.minBudgetUsd,
    fixNotStarted: budget.fixNotStarted,
    headSha,
    changes: diff === null ? null : changesOf(diff),
    uncommitted:
      uncommittedPaths === null || uncommittedPaths === undefined
        ? null
        : limitedPaths(uncommittedPaths),
    reviewFlags:
      diff === null || headSha === null
        ? null
        : await flagsOf(deps, run, productId, workspace.base, headSha, diff),
  };
}
