import {
  outputTail,
  type RunContext,
  RunFailure,
  setPhase,
} from "@/server/application/run-work-item-context";
import {
  type FixProblem,
  fixPrompt,
} from "@/server/application/run-work-item-prompts";
import { findSetupProblems } from "@/server/application/run-work-item-setup";
import {
  NO_CONFIG,
  type Problem,
  type VerifiedConfig,
} from "@/server/application/run-work-item-verification";
import {
  COMMIT_TRAILER,
  hasCommitTrailer,
  isRevision,
} from "@/server/domain/run";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";

type Commit = Awaited<
  ReturnType<RunContext["deps"]["git"]["commitsBetween"]>
>[number];

// エージェントに直させる回数の上限。検証のコマンドと末尾の行を合わせて数える。
export const MAX_FIXES = 2;

/** 検証を通った作業。 */
export type Verified = {
  /** 直させた回数。 */
  readonly fixCount: number;
  /** 検証を通ったときの、範囲の起点(`RunContext.base`)より後のコミットの SHA を、古い順に空白でつないだもの。 */
  readonly commits: string;
  /** 検証を通ったときの HEAD のコミットの SHA。push するのは、このコミット。 */
  readonly head: string;
  /** 検証に使った設定。初期設定の項目は、エージェントが書いて、このとき読んだもの。 */
  readonly config: VerifiedConfig;
};

// 失敗の詳細に残す、問題の文。出力があれば、問題の文の次の行から続ける。
function problemText(problem: Problem): string {
  return problem.check === undefined
    ? problem.detail
    : `${problem.detail}\n${problem.check.output}`;
}

// エージェントに渡す問題。検証の名前は、ファクトリーの文に混ぜず、区切りの中だけで渡す。
function toFixProblem(problem: Problem): FixProblem {
  if (problem.fix !== undefined) return problem.fix;
  return problem.check === undefined
    ? { detail: problem.detail }
    : { check: problem.check };
}

/**
 * エージェントの作業を検証し、通らなければ同じセッションで直させる。
 *
 * 直させるのは、合わせて2回まで。それでも通らなければ、最初に見つけた問題の種類で失敗にする。
 * 通らなかった検証の名前は、変わったときに実行へ書く。次の検証で通れば、null に戻す。
 * worktree の HEAD が実行のブランチを指していなければ、ほかを確かめずに、ブランチへ戻らせる。
 * 確かめるのは HEAD のコミットで、push の前にはブランチの先頭がそれと同じかを確かめるので、違えば検証が通っても push できないため。
 * コミットがなければ、直させずに失敗にする。
 * 修正の実行は、範囲の起点が HEAD の祖先でなければ(履歴を書き換えた)、検証のコマンドを流さずに、書き換える前へ戻らせる。
 *
 * 初期設定の項目は、検証のコマンドを、エージェントが書いた設定から読む(`findSetupProblems`)。読めない設定と、許していない変更も、直させる問題にする。
 *
 * @param context 準備を終えた実行。
 * @returns 直させた回数と、検証を通ったコミットと、検証に使った設定。
 */
export async function verifyWithFixes(context: RunContext): Promise<Verified> {
  const { deps, run } = context;
  // 一時停止から再開した実行は、直した回数と、通らなかった検証の名前を、実行の記録から引き継ぐ。
  let fixCount = run.fixCount;
  let recordedCheck = run.failedCheck;
  for (;;) {
    setPhase(context, "verifying");
    const { problems, commits, head, config } = await verify(context);
    // git の確かめは止める合図を受けないので、止めた後に、直しを数えることも、PR の段階へ進むこともしないよう、ここで確かめる。
    context.stop.check();
    const failedCheck =
      problems.find((problem) => problem.check !== undefined)?.check?.name ??
      null;
    if (failedCheck !== recordedCheck) {
      deps.runs.update(run.id, { failedCheck });
      recordedCheck = failedCheck;
    }
    const [first] = problems;
    if (first === undefined) return { fixCount, commits, head, config };
    // 実行の記録から引き継いだ回数は、上限を超えていることもあるので、超えたときも止める。
    if (fixCount >= MAX_FIXES) {
      throw new RunFailure(first.kind, problems.map(problemText).join("\n\n"));
    }
    fixCount += 1;
    deps.runs.update(run.id, { phase: "fixing", fixCount });
    await context.session.work(
      fixPrompt(problems.map(toFixProblem), () => deps.ids.generate()),
    );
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
  const away = await headAway(context);
  return away === undefined
    ? undefined
    : awayText(context.run.branch, away.current);
}

// HEAD が実行のブランチを離れていれば、今指しているブランチ(detached HEAD なら null)を返す。
async function headAway(
  context: RunContext,
): Promise<{ readonly current: string | null } | undefined> {
  const current = await context.deps.git.currentBranch(context.worktree);
  return current === context.run.branch ? undefined : { current };
}

// HEAD の場所を書いた理由の文。`current` は HEAD が指すブランチで、detached HEAD なら null。
function awayText(branch: string, current: string | null): string {
  const where = current === null ? "HEAD is detached" : `HEAD is on ${current}`;
  return `the worktree is not on the branch ${branch} (${where})`;
}

/**
 * 範囲の起点(`RunContext.base`)より後から `tip` までのコミットの SHA を、古い順に空白でつないで返す。
 *
 * コミットの並びは、SHA から参照のない一時のリポジトリで読む(`commitsBetween`)。
 *
 * @param context 準備を終えた実行。
 * @param tip 終わりのコミットの SHA。ブランチの先頭を、呼ぶ側が1回読んだもの。
 * @returns コミットの並び。検証の後にブランチが変わっていないかを比べるのに使う。
 */
export async function committedShas(
  context: RunContext,
  tip: string,
): Promise<string> {
  return shaList(await commitsOf(context, tip));
}

// 範囲の起点の後から `tip` までのコミット。複製の履歴を偽る置き場を通さずに読む。
function commitsOf(
  context: RunContext,
  tip: string,
): Promise<readonly Commit[]> {
  return context.deps.git.commitsBetween(
    context.run.repository,
    context.base,
    tip,
  );
}

function shaList(commits: readonly Commit[]): string {
  return commits.map((commit) => commit.sha).join(" ");
}

// 1回分の検証。問題がなければ、検証を通ったコミットの並びと HEAD のコミットも返す。
// 設定は、検証に使ったもの。問題があるときは、使われない。
async function verify(context: RunContext): Promise<{
  problems: readonly Problem[];
  commits: string;
  head: string;
  config: VerifiedConfig;
}> {
  const away = await headAway(context);
  if (away !== undefined) {
    const { branch } = context.run;
    const back = `switch back to ${branch} and bring your commits to it`;
    return {
      problems: [
        {
          kind: "checks_failed",
          detail: `${awayText(branch, away.current)}: ${back}`,
          // ブランチの名前はエージェントが決めたものなので、直させる文では、区切りの中だけで渡す。
          ...(away.current === null
            ? {}
            : {
                fix: {
                  detail: `the worktree is not on the branch ${branch} (HEAD is on the branch in the tag below): ${back}`,
                  currentBranch: away.current,
                },
              }),
        },
      ],
      commits: "",
      head: "",
      config: NO_CONFIG,
    };
  }
  // HEAD は、実行のブランチを指している。先頭は、そのブランチの参照から SHA で読み、以後は SHA だけで指す。
  const head = await context.deps.git.branchHead(
    context.worktree,
    context.run.branch,
  );
  const commits = head === undefined ? [] : await commitsOf(context, head);
  if (head === undefined || commits.length === 0) {
    throw new RunFailure("no_commits", "the agent made no commits");
  }
  // 修正の実行は、PR のコミットを書き換えられない。起点が HEAD の祖先でなければ、検証のコマンドを流す前に、直させる。
  if (
    isRevision(context.run) &&
    !(await context.deps.git.isAncestor(
      context.run.repository,
      context.base,
      head,
    ))
  ) {
    const { branch } = context.run;
    const base = context.base.slice(0, SHORT_SHA_LENGTH);
    return {
      problems: [
        {
          kind: "checks_failed",
          detail: `the history of the branch ${branch} was rewritten: ${base}, the commit the run started from, is not in the history of HEAD. Do not rewrite, rebase or reset the commits: restore the branch to ${base} and add your changes as new commits on top of it`,
        },
      ],
      commits: "",
      head: "",
      config: NO_CONFIG,
    };
  }
  return {
    ...(await findProblems(context, commits, head)),
    commits: shaList(commits),
    head,
  };
}

// 問題を、失敗の種類を決める順に並べる。コミットしていない変更、通らない検証、末尾の行のないコミットの順。
// 検証のコマンドは、最初に通らなかったところで止める。
async function findProblems(
  context: RunContext,
  commits: readonly Commit[],
  head: string,
): Promise<{ problems: readonly Problem[]; config: VerifiedConfig }> {
  const { deps, worktree } = context;
  const problems: Problem[] = [];
  // 検証のコマンドより先に確かめる。検証のコマンドが作るファイル(出力やキャッシュ)は、
  // リポジトリが .gitignore で無視している前提とする。無視していなければ、毎回コミットしていない変更とみなされる。
  const clean = await deps.git.isClean(worktree);
  if (!clean) {
    problems.push({
      kind: "checks_failed",
      detail: "the worktree has uncommitted changes",
    });
  }
  // 初期設定の項目は、エージェントが書いた設定を読み、その `setup` と `checks` を流す。
  let config: VerifiedConfig;
  if (context.config === null) {
    const setup = await findSetupProblems(context, head, clean, (found) =>
      runChecks(context, found.checks),
    );
    problems.push(...setup.problems);
    config = setup.config;
  } else {
    config = context.config;
    const failed = await runChecks(context, config.checks);
    if (failed !== undefined) problems.push(failed);
  }
  const unsigned = commits.filter(
    (commit) => !hasCommitTrailer(commit.message),
  );
  if (unsigned.length > 0) {
    problems.push({
      kind: "missing_trailer",
      detail: `commits without the line "${COMMIT_TRAILER}": ${unsigned
        .map((commit) => commit.sha.slice(0, SHORT_SHA_LENGTH))
        .join(", ")}`,
    });
  }
  return { problems, config };
}

// 検証のコマンドを順に流し、最初に通らなかったところで止める。
async function runChecks(
  context: RunContext,
  checks: VerifiedConfig["checks"],
): Promise<Problem | undefined> {
  for (const check of checks) {
    const result = await context.usage.runCommand(check.run);
    if (!result.ok) {
      return {
        kind: "checks_failed",
        detail: `check ${check.name} failed:`,
        check: { name: check.name, output: outputTail(result.output) },
      };
    }
  }
  return undefined;
}
