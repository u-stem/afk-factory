import {
  outputTail,
  type RunContext,
  RunFailure,
  setPhase,
} from "@/server/application/run-work-item-context";
import { COMMIT_TRAILER } from "@/server/domain/run";

// エージェントに直させる回数の上限。検証のコマンドと末尾の行を合わせて数える。
const MAX_FIXES = 2;

const SHORT_SHA_LENGTH = 7;

type Problem = {
  readonly kind: "checks_failed" | "missing_trailer";
  readonly detail: string;
};

/**
 * エージェントの作業を検証し、通らなければ同じセッションで直させる。
 *
 * 直させるのは、合わせて2回まで。それでも通らなければ、最初に見つけた問題の種類で失敗にする。
 * コミットがなければ、直させずに失敗にする。
 *
 * @param context 準備を終えた実行。
 * @returns 直させた回数。
 */
export async function verifyWithFixes(context: RunContext): Promise<number> {
  const { deps, run } = context;
  let fixCount = 0;
  for (;;) {
    setPhase(context, "verifying");
    const problems = await findProblems(context);
    const [first] = problems;
    if (first === undefined) return fixCount;
    if (fixCount === MAX_FIXES) {
      throw new RunFailure(
        first.kind,
        problems.map((problem) => problem.detail).join("\n\n"),
      );
    }
    fixCount += 1;
    deps.runs.update(run.id, { phase: "fixing", fixCount });
    await context.session.run(fixPrompt(problems), null);
  }
}

// 問題を、失敗の種類を決める順に並べる。コミットしていない変更、通らない検証、末尾の行のないコミットの順。
// 検証のコマンドは、最初に通らなかったところで止める。
async function findProblems(context: RunContext): Promise<readonly Problem[]> {
  const { deps, worktree } = context;
  const commits = await deps.git.commitsSince(worktree, context.sha);
  if (commits.length === 0) {
    throw new RunFailure("no_commits", "the agent made no commits");
  }
  const problems: Problem[] = [];
  if (!(await deps.git.isClean(worktree))) {
    problems.push({
      kind: "checks_failed",
      detail: "the worktree has uncommitted changes",
    });
  }
  for (const check of context.config.checks) {
    const result = await deps.commands.run(
      worktree,
      check.run,
      context.commandTimeoutMs,
    );
    if (!result.ok) {
      problems.push({
        kind: "checks_failed",
        detail: `check ${check.name} failed:\n${outputTail(result.output)}`,
      });
      break;
    }
  }
  const unsigned = commits.filter(
    (commit) =>
      !commit.message.split("\n").some((line) => line === COMMIT_TRAILER),
  );
  if (unsigned.length > 0) {
    problems.push({
      kind: "missing_trailer",
      detail: `commits without the line "${COMMIT_TRAILER}": ${unsigned
        .map((commit) => commit.sha.slice(0, SHORT_SHA_LENGTH))
        .join(", ")}`,
    });
  }
  return problems;
}

function fixPrompt(problems: readonly Problem[]): string {
  return [
    "ファクトリーの検証が通りませんでした。次の問題を直して、コミットしてください。",
    ...problems.map((problem) => problem.detail),
  ].join("\n\n");
}
