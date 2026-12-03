import {
  outputTail,
  type RunContext,
  RunFailure,
  setPhase,
  SHORT_SHA_LENGTH,
} from "@/server/application/run-work-item-context";
import { COMMIT_TRAILER } from "@/server/domain/run";

type Commit = Awaited<
  ReturnType<RunContext["deps"]["git"]["commitsSince"]>
>[number];

// エージェントに直させる回数の上限。検証のコマンドと末尾の行を合わせて数える。
export const MAX_FIXES = 2;

/** 検証を通った作業。 */
export type Verified = {
  /** 直させた回数。 */
  readonly fixCount: number;
  /** 検証を通ったときの、着手より後のコミットの SHA を、古い順に空白でつないだもの。 */
  readonly commits: string;
  /** 検証を通ったときの HEAD のコミットの SHA。push するのは、このコミット。 */
  readonly head: string;
};

type Problem = {
  readonly kind: "checks_failed" | "missing_trailer";
  readonly detail: string;
  /** 通らなかった検証の名前。検証のコマンドが通らなかった問題だけが持つ。 */
  readonly check?: string;
};

/**
 * エージェントの作業を検証し、通らなければ同じセッションで直させる。
 *
 * 直させるのは、合わせて2回まで。それでも通らなければ、最初に見つけた問題の種類で失敗にする。
 * 通らなかった検証の名前は、変わったときに実行へ書く。次の検証で通れば、null に戻す。
 * worktree の HEAD が実行のブランチを指していなければ、ほかを確かめずに、ブランチへ戻らせる。
 * 確かめるのは HEAD のコミットで、push の前にはブランチの先頭がそれと同じかを確かめるので、違えば検証が通っても push できないため。
 * コミットがなければ、直させずに失敗にする。
 *
 * @param context 準備を終えた実行。
 * @returns 直させた回数と、検証を通ったコミット。
 */
export async function verifyWithFixes(context: RunContext): Promise<Verified> {
  const { deps, run } = context;
  let fixCount = 0;
  let recordedCheck: string | null = null;
  for (;;) {
    setPhase(context, "verifying");
    const { problems, commits, head } = await verify(context);
    const failedCheck =
      problems.find((problem) => problem.check !== undefined)?.check ?? null;
    if (failedCheck !== recordedCheck) {
      deps.runs.update(run.id, { failedCheck });
      recordedCheck = failedCheck;
    }
    const [first] = problems;
    if (first === undefined) return { fixCount, commits, head };
    if (fixCount === MAX_FIXES) {
      throw new RunFailure(
        first.kind,
        problems.map((problem) => problem.detail).join("\n\n"),
      );
    }
    fixCount += 1;
    deps.runs.update(run.id, { phase: "fixing", fixCount });
    await context.session.work(fixPrompt(problems));
  }
}

/**
 * worktree の HEAD が、実行のブランチを指しているかを確かめる。
 *
 * @param context 準備を終えた実行。
 * @returns 指していれば undefined。指していなければ、HEAD のある場所を含む、人が読める理由。
 */
export async function leftBranch(
  context: RunContext,
): Promise<string | undefined> {
  const { branch } = context.run;
  const current = await context.deps.git.currentBranch(context.worktree);
  if (current === branch) return undefined;
  const where = current === null ? "HEAD is detached" : `HEAD is on ${current}`;
  return `the worktree is not on the branch ${branch} (${where})`;
}

/**
 * 着手より後のコミットの SHA を、古い順に空白でつないで返す。
 *
 * @param context 準備を終えた実行。
 * @returns コミットの並び。検証の後にブランチが変わっていないかを比べるのに使う。
 */
export async function committedShas(context: RunContext): Promise<string> {
  return shaList(
    await context.deps.git.commitsSince(context.worktree, context.sha),
  );
}

function shaList(commits: readonly Commit[]): string {
  return commits.map((commit) => commit.sha).join(" ");
}

// 1回分の検証。問題がなければ、検証を通ったコミットの並びと HEAD のコミットも返す。
async function verify(
  context: RunContext,
): Promise<{ problems: readonly Problem[]; commits: string; head: string }> {
  const left = await leftBranch(context);
  if (left !== undefined) {
    const { branch } = context.run;
    return {
      problems: [
        {
          kind: "checks_failed",
          detail: `${left}: switch back to ${branch} and bring your commits to it`,
        },
      ],
      commits: "",
      head: "",
    };
  }
  const commits = await context.deps.git.commitsSince(
    context.worktree,
    context.sha,
  );
  // 並びの最後が HEAD のコミット。
  const head = commits.at(-1);
  if (head === undefined) {
    throw new RunFailure("no_commits", "the agent made no commits");
  }
  return {
    problems: await findProblems(context, commits),
    commits: shaList(commits),
    head: head.sha,
  };
}

// 問題を、失敗の種類を決める順に並べる。コミットしていない変更、通らない検証、末尾の行のないコミットの順。
// 検証のコマンドは、最初に通らなかったところで止める。
async function findProblems(
  context: RunContext,
  commits: readonly Commit[],
): Promise<readonly Problem[]> {
  const { deps, worktree } = context;
  const problems: Problem[] = [];
  // 検証のコマンドより先に確かめる。検証のコマンドが作るファイル(出力やキャッシュ)は、
  // リポジトリが .gitignore で無視している前提とする。無視していなければ、毎回コミットしていない変更とみなされる。
  if (!(await deps.git.isClean(worktree))) {
    problems.push({
      kind: "checks_failed",
      detail: "the worktree has uncommitted changes",
    });
  }
  for (const check of context.config.checks) {
    const result = await context.usage.runCommand(check.run);
    if (!result.ok) {
      problems.push({
        kind: "checks_failed",
        detail: `check ${check.name} failed:\n${outputTail(result.output)}`,
        check: check.name,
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
