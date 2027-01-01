import {
  type RunContext,
  RunFailure,
} from "@/server/application/run-work-item-context";

/**
 * 作業のフォルダが、検証済みのコミットのまま、実行のブランチにいて、変更がないか。
 *
 * @param context 準備を終えた実行。
 * @param head 検証済みのコミット。
 */
export async function isAt(
  context: RunContext,
  head: string,
): Promise<boolean> {
  const { deps, run } = context;
  const branch = await deps.git.currentBranch(context.worktree);
  const tip = await deps.git.branchHead(
    run.repository,
    context.worktree,
    run.branch,
  );
  const clean = await deps.git.isClean(context.worktree);
  context.stop.check();
  return branch === run.branch && tip === head && clean;
}

/**
 * エージェントの作業の後の、ブランチの状態を読む。
 *
 * 履歴を読めなければ、ログに残し、`moved` と見なす。
 *
 * @param context 準備を終えた実行。
 * @param head 作業の前の先頭のコミット。
 * @returns `moved` は、ブランチを離れたか、`head` の子孫でなくなった。`unchanged` は、`head` のまま。`advanced` は、`head` の上にコミットが足された。
 */
export async function branchAfterWork(
  context: RunContext,
  head: string,
): Promise<"moved" | "unchanged" | "advanced"> {
  const { deps, run } = context;
  const branch = await deps.git.currentBranch(context.worktree);
  if (branch !== run.branch) return "moved";
  const tip = await deps.git.branchHead(
    run.repository,
    context.worktree,
    run.branch,
  );
  if (tip === undefined) return "moved";
  if (tip === head) return "unchanged";
  try {
    return (await deps.git.isAncestor(run.repository, head, tip))
      ? "advanced"
      : "moved";
  } catch (error) {
    context.stop.check();
    deps.logError(
      `Failed to read the history of the branch of run ${run.id} after the work:`,
      error,
    );
    return "moved";
  }
}

/**
 * 作業のフォルダを、検証済みのコミットに戻す。コミットも、変更も、新しいファイルも消える。git が無視するファイルは残る。
 *
 * 戻せなければ、作業のフォルダの状態を言えないので、PR を作らず、失敗(`publish_failed`)にする。止めた後の失敗は、止めた側が書く。
 *
 * @param context 準備を終えた実行。
 * @param head 検証済みのコミット。
 * @param after 何の後に戻すか。ログと失敗の詳細に書く、英語の句。
 */
export async function putBack(
  context: RunContext,
  head: string,
  after: string,
): Promise<void> {
  const { deps, run } = context;
  try {
    await deps.git.restoreWorktree(
      run.repository,
      context.worktree,
      run.branch,
      head,
    );
  } catch (error) {
    context.stop.check();
    deps.logError(
      `Failed to put the branch of run ${run.id} back to the verified commit:`,
      error,
    );
    throw new RunFailure(
      "publish_failed",
      `could not put the branch back to the verified commit after ${after}`,
    );
  }
  context.stop.check();
}

/**
 * リポジトリのコマンドの後に、作業のフォルダを、検証済みのコミットに揃える。揃っていれば、触れない。
 *
 * コマンドが `.git` を壊すと、状態を読むこと自体が失敗する。そのときも、戻すことを試み、戻せなければ失敗にする(`putBack`)。
 *
 * @param context 準備を終えた実行。
 * @param head 検証済みのコミット。
 * @param after 何の後に戻すか。ログと失敗の詳細に書く、英語の句。
 */
export async function settleWorktree(
  context: RunContext,
  head: string,
  after: string,
): Promise<void> {
  let settled = false;
  try {
    settled = await isAt(context, head);
  } catch (error) {
    context.stop.check();
    context.deps.logError(
      `Failed to read the worktree of run ${context.run.id} after ${after}:`,
      error,
    );
  }
  if (!settled) await putBack(context, head, after);
}
