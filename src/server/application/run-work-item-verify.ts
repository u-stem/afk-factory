import {
  type AgentSession,
  mergedCleanly,
  outputTail,
  type RunContext,
  RunFailure,
  setPhase,
} from "@/server/application/run-work-item-context";
import { findFailedService } from "@/server/application/run-work-item-place";
import {
  type FixProblem,
  fixPrompt,
} from "@/server/application/run-work-item-prompts";
import { findSetupProblems } from "@/server/application/run-work-item-setup";
import {
  NO_CONFIG,
  type Problem,
  serviceProblem,
  type VerifiedConfig,
} from "@/server/application/run-work-item-verification";
import {
  commitSignatureOf,
  hasAnyCommitSignature,
} from "@/server/domain/commit-signature";
import { FIX_LIMITS } from "@/server/domain/fix-limits";
import {
  FIX_NOT_STARTED_DETAIL_PREFIX,
  isRevision,
  NO_COMMITS_DETAIL,
  workTreeOwnerId,
} from "@/server/domain/run";
import { SHORT_SHA_LENGTH } from "@/server/domain/short-sha";
import { toSingleLine } from "@/server/domain/untrusted-text";
import type { LaunchLabel } from "@/server/domain/work-log";

type Commit = Awaited<
  ReturnType<RunContext["deps"]["git"]["commitsBetween"]>
>[number];

// エージェントに直させる回数の上限。検証のコマンドと署名と衝突の印を合わせて数える。整形だけの直しは数えない(`FIX_LIMITS.formatRounds`)。
export const MAX_FIXES = 2;

// 衝突の印が残るファイルを、エージェントに渡す数の上限。超えた分は、直した後の検証で、また見つかる。
const MARKER_PATHS_MAX = 100;

// 失敗の詳細に書く、衝突の印が残るファイルの数の上限と、パス1つの長さの上限(コードポイントの数)。
const MARKER_DETAIL_PATHS_MAX = 10;
const MARKER_DETAIL_PATH_LENGTH = 100;

/** 検証を通った作業。 */
export type Verified = {
  /** 直させた回数。 */
  readonly fixCount: number;
  /** 検証を通ったときの、範囲の起点(`RunContext.base`)より後のコミットの SHA を、古い順に空白でつないだもの。空になるのは、衝突なしに取り込めた既定のブランチだけを push する実行(`mergedCleanly`)だけである。 */
  readonly commits: string;
  /** 検証を通ったときの HEAD のコミットの SHA。push するのは、このコミット。 */
  readonly head: string;
  /** 検証に使った設定。初期設定のタスクは、エージェントが書いて、このとき読んだもの。 */
  readonly config: VerifiedConfig;
  /** 通った回の検証に掛かった時間(ミリ秒)。同じ検証を後でもう一度流すときの、長さの見込みに使う。 */
  readonly checkMs: number;
};

// 失敗の詳細に残す、問題の文。出力があれば、問題の文の次の行から続ける。添える文は、出力と段落を分ける。
// 問題が1つだけで、出力が空なら、添える文は入れない。画面は、見出しの後が空のときだけ、何も出力しなかったと出すため(`failureOutput`)。
function problemText(
  { detail, check, note }: Problem,
  _index: number,
  problems: readonly Problem[],
): string {
  const text = check === undefined ? detail : `${detail}\n${check.output}`;
  const silent = problems.length === 1 && check?.output.trim() === "";
  return note === undefined || silent ? text : `${text}\n\n${note.detail}`;
}

// エージェントに渡す問題。検証の名前は、ファクトリーの文に混ぜず、区切りの中だけで渡す。
function toFixProblem(problem: Problem): FixProblem {
  if (problem.fix !== undefined) return problem.fix;
  return problem.check === undefined
    ? { detail: problem.detail }
    : {
        check: problem.check,
        ...(problem.note === undefined ? {} : { detail: problem.note.fix }),
      };
}

/** 検証と直しの周回の、呼び方の指定。省くと、実装の作業の検証である。 */
export type VerifyOptions = {
  /**
   * 直させてよい、数える直しの回数。省くと `MAX_FIXES`。
   * 数えるのは、この周回の中で直させた回数である(`own`)。
   */
  readonly maxFixes?: number;
  /**
   * 直させるセッション。省くと、主のセッション。
   * PR 前のレビューの指摘を直した後の検証は、直す段の上限を重ねた主のセッションを渡す。
   */
  readonly session?: AgentSession;
  /**
   * `own` なら、実行の段階と、直した回数と、通らなかった検証の名前を、実行に書かない。
   * 実行が記録している回数(`run.fixCount`)から数え始めず、0 から数える。
   * 省くと、実装の作業の検証で、すべて書く。
   */
  readonly own?: boolean;
  /** 直させる起動の名前。省くと、起動する時点の実行の段階。 */
  readonly label?: LaunchLabel;
  /**
   * 主のセッションがまだないときだけ、直しの文の前に添える文を作る。
   * エージェントを起こさずに検証へ来た実行(`mergedCleanly`)は、直しが最初の起動になり、タスクも依頼も知らないためである。
   */
  readonly introduction?: () => string | Promise<string>;
  /** 直させる直前に、毎回呼ぶ。 */
  readonly beforeFix?: () => void;
  /** 直しが触れた確認を、直した後にやり直させるか(`fixPrompt`)。省くと、頼まない。 */
  readonly recheck?: () => boolean;
};

/**
 * エージェントの作業を検証し、通らなければ同じセッションで直させる。
 *
 * 直させるのは、合わせて2回まで。それでも通らなければ、最初に見つけた問題の種類で失敗にする。
 * PR 前のレビューの指摘を直した後の検証は、同じ周回を、1回の直しと、直す段の上限を重ねたセッションで流し、実行の記録を書かない(`VerifyOptions`)。
 * 整形の検証(`kind: "format"`)の失敗だけを直させる回は、数えない。数えない回にも、`FIX_LIMITS.formatRounds` までの限りがある。
 * 実行の金額の残りが、直しの下限(`FIX_LIMITS.minBudgetUsd`。数えない整形だけの直しは `minFormatBudgetUsd`)に足りなければ、直しを始めずに、同じ種類の失敗にする。
 * 整形の検証は、通らなくても、後ろの検証を流し続ける。直させる問題には、整形の失敗と、整形でない最初の失敗を、まとめて載せる。
 * 通らなかった検証の名前は、変わったときに実行へ書く。整形でない検証があれば、その名前を書く。次の検証で通れば、null に戻す。
 * worktree の HEAD が実行のブランチを指していなければ、ほかを確かめずに、ブランチへ戻らせる。
 * 確かめるのは HEAD のコミットで、push の前にはブランチの先頭がそれと同じかを確かめるので、違えば検証が通っても push できないため。
 * 衝突なしに取り込めた既定のブランチを push するための実行(`mergedCleanly`)は、足したコミットがなくても検証する。
 * ほかの実行は、コミットがなければ、直させずに失敗にする。段階は、検証に進める前に確かめるので、そのときの実装(直しの後なら直し)のまま残す。
 * 修正の実行は、範囲の起点が HEAD の祖先でなければ(履歴を書き換えた)、検証のコマンドを流さずに、書き換える前へ戻らせる。
 *
 * 初期設定のタスクは、検証のコマンドを、エージェントが書いた設定から読む(`findSetupProblems`)。読めない設定と、許していない変更も、直させる問題にする。
 *
 * @param context 準備を終えた実行。
 * @returns 直させた回数と、検証を通ったコミットと、検証に使った設定。
 */
export async function verifyWithFixes(
  context: RunContext,
  options: VerifyOptions = {},
): Promise<Verified> {
  const { deps, run } = context;
  const { maxFixes = MAX_FIXES, session = context.session, label } = options;
  const writes = options.own !== true;
  // 一時停止から再開した実行は、直した回数と、通らなかった検証の名前を、実行の記録から引き継ぐ。
  let fixCount = writes ? run.fixCount : 0;
  let recordedCheck = run.failedCheck;
  // 上限に数えなかった、整形だけの直しの回数。一時停止から再開した流れは、数え直す。
  let formatRounds = 0;
  for (;;) {
    // 検証に進むのは、確かめるコミットがあるとき(か、ブランチを離れていて、戻らせるとき)だけである。
    // コミットがなければ、段階を進める前に失敗にして、実装(か直し)で止まった実行として残す。
    const state = await inspectBranch(context);
    if (writes) setPhase(context, "verifying");
    const startedAt = deps.clock.now().getTime();
    const { problems, commits, head, config } = await verify(context, state);
    const checkMs = deps.clock.now().getTime() - startedAt;
    // git の確かめは止める合図を受けないので、止めた後に、直しを数えることも、PR の段階へ進むこともしないよう、ここで確かめる。
    context.stop.check();
    const failedCheck = recordedCheckOf(problems);
    if (writes && failedCheck !== recordedCheck) {
      deps.runs.update(run.id, { failedCheck });
      recordedCheck = failedCheck;
    }
    const [first] = problems;
    if (first === undefined) {
      return { fixCount, commits, head, config, checkMs };
    }
    // 整形の失敗だけなら、上限に数えずに直させる。回数に限りがあり、超えた分は、ほかの直しと同じに数える。
    const free =
      problems.every((problem) => problem.format === true) &&
      formatRounds < FIX_LIMITS.formatRounds;
    // 実行の記録から引き継いだ回数は、上限を超えていることもあるので、超えたときも止める。
    if (!free && fixCount >= maxFixes) {
      throw new RunFailure(first.kind, problems.map(problemText).join("\n\n"));
    }
    // 直しの後に PR の本文を書かせる分まで残らないなら、直しを始めない。残りがなければ、`budgetLeft` が投げる。
    // 数えない整形だけの直しは、短く安いので、PR の本文の分だけを取っておく。
    const minBudget = free
      ? FIX_LIMITS.minFormatBudgetUsd
      : FIX_LIMITS.minBudgetUsd;
    const budgetLeft = budgetLeftWith(context, problems);
    if (budgetLeft < minBudget) {
      throw new RunFailure(
        first.kind,
        [
          `${FIX_NOT_STARTED_DETAIL_PREFIX}${budgetLeft.toFixed(2)} of the budget was left (it needs at least $${minBudget.toFixed(2)})`,
          ...problems.map(problemText),
        ].join("\n\n"),
        { fixNotStarted: true },
      );
    }
    if (free) formatRounds += 1;
    else fixCount += 1;
    if (writes) deps.runs.update(run.id, { phase: "fixing", fixCount });
    await session.work(
      await fixTask(context, options, problems),
      "build",
      label,
    );
  }
}

// 直させる前の用意(`VerifyOptions.beforeFix`)をして、直しの文を作る。主のセッションがまだなければ、タスクと依頼を伝える文を前に添える(`VerifyOptions.introduction`)。
async function fixTask(
  context: RunContext,
  { introduction, beforeFix, recheck }: VerifyOptions,
  problems: readonly Problem[],
): Promise<string> {
  beforeFix?.();
  const fix = fixPrompt(
    problems.map(toFixProblem),
    () => context.deps.ids.generate(),
    recheck?.(),
  );
  return introduction === undefined || context.usage.sessionId() !== null
    ? fix
    : `${await introduction()}\n\n${fix}`;
}

// 実行の金額の残り。残りがなければ、数えるものが投げる失敗の詳細に、見つかった問題を続けて投げ直す。
// 種類は変えない。人が、何が通らなかったかを、失敗の詳細で読めるようにするため。
function budgetLeftWith(
  context: RunContext,
  problems: readonly Problem[],
): number {
  try {
    return context.usage.budgetLeft();
  } catch (error) {
    if (!(error instanceof RunFailure)) throw error;
    throw new RunFailure(
      error.kind,
      [error.message, ...problems.map(problemText)].join("\n\n"),
    );
  }
}

// 実行に書く、通らなかった検証の名前。整形でない検証があれば、その最初のものにする。
// 整形の検証は、後ろの検証が通らなくても通らないことが多い。繰り返す失敗を名前でまとめるとき、原因の検証を名前にするため。
function recordedCheckOf(problems: readonly Problem[]): string | null {
  const failed = problems.filter((problem) => problem.check !== undefined);
  const chosen = failed.find((problem) => problem.format !== true) ?? failed[0];
  return chosen?.check?.name ?? null;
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

// 検証に進む前に確かめた、worktree の HEAD の場所。
type BranchState =
  | { readonly kind: "away"; readonly current: string | null }
  | {
      readonly kind: "on";
      readonly head: string;
      readonly commits: readonly Commit[];
    };

// 検証に進めるかを決める。HEAD が実行のブランチを離れていれば、コミットは確かめない。
// 離れていると、ブランチが空に見えても、エージェントはコミットしているかもしれないため。
// HEAD は実行のブランチを指している。先頭は、そのブランチの参照から SHA で読み、以後は SHA だけで指す。
// そのブランチにコミットがなければ、検証に進めず、`no_commits` で失敗にする。
// 衝突なしに取り込めた実行だけは、範囲の起点(取り込みのマージのコミット)そのものを検証する。起点より前へ戻したブランチは、`verify` が履歴の書き換えとして直させる。
async function inspectBranch(context: RunContext): Promise<BranchState> {
  const away = await headAway(context);
  if (away !== undefined) return { kind: "away", current: away.current };
  const head = await context.deps.git.branchHead(
    context.run.repository,
    context.worktree,
    context.run.branch,
  );
  const commits = head === undefined ? [] : await commitsOf(context, head);
  if (head === undefined || (commits.length === 0 && !mergedCleanly(context))) {
    throw new RunFailure("no_commits", NO_COMMITS_DETAIL);
  }
  return { kind: "on", head, commits };
}

// 1回分の検証。問題がなければ、検証を通ったコミットの並びと HEAD のコミットも返す。
// 設定は、検証に使ったもの。問題があるときは、使われない。
async function verify(
  context: RunContext,
  state: BranchState,
): Promise<{
  problems: readonly Problem[];
  commits: string;
  head: string;
  config: VerifiedConfig;
}> {
  if (state.kind === "away") {
    const { branch } = context.run;
    const back = `switch back to ${branch} and bring your commits to it`;
    return {
      problems: [
        {
          kind: "checks_failed",
          detail: `${awayText(branch, state.current)}: ${back}`,
          // ブランチの名前はエージェントが決めたものなので、直させる文では、区切りの中だけで渡す。
          ...(state.current === null
            ? {}
            : {
                fix: {
                  detail: `the worktree is not on the branch ${branch} (HEAD is on the branch in the tag below): ${back}`,
                  currentBranch: state.current,
                },
              }),
        },
      ],
      commits: "",
      head: "",
      config: NO_CONFIG,
    };
  }
  const { head, commits } = state;
  // 修正の実行は、PR のコミットを書き換えられない。起点が HEAD の祖先でなければ、検証のコマンドを流す前に、直させる。
  if (
    context.runKind.kind === "revision" &&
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

// 衝突の解消の実行が、検証した先頭の木に、自動のマージが書いた衝突の印を残していないかを確かめる。
// 衝突の印の行だけを探す(`conflictMarkerPaths`)。解消の仕方が正しいかは、確かめない。
// 衝突の解消の実行でなければ、探さない。
async function conflictMarkerProblems(
  context: RunContext,
  head: string,
): Promise<Problem[]> {
  const { resolution } = context;
  if (resolution === null) return [];
  const paths = await context.deps.git.conflictMarkerPaths(
    context.run.repository,
    head,
    resolution.headSha,
    resolution.targetSha,
  );
  if (paths.length === 0) return [];
  const shown = paths
    .slice(0, MARKER_DETAIL_PATHS_MAX)
    .map((path) => toSingleLine(path, MARKER_DETAIL_PATH_LENGTH));
  const more = paths.length - shown.length;
  return [
    {
      kind: "conflict_unresolved",
      detail: `conflict markers are left in ${paths.length} file(s): ${shown.join(", ")}${more > 0 ? `, and ${more} more` : ""}`,
      fix: {
        detail: `conflict markers are left in ${paths.length} file(s) (the paths are in the tag below): resolve the conflicts there, remove every conflict marker line (the lines that start with \`<<<<<<< \` or \`>>>>>>> \`), and commit`,
        paths: {
          label: "conflict-markers",
          list: paths.slice(0, MARKER_PATHS_MAX),
        },
      },
    },
  ];
}

// 問題を、失敗の種類を決める順に並べる。残った衝突の印、コミットしていない変更、通らない検証、署名のないコミットの順。
// 衝突の印を先に置く。印が残る原因は、印そのものだからである。印があれば、検証のコマンドも通らないことが多い。
// 検証のコマンドは、整形でない検証が最初に通らなかったところで止める(`runChecks`)。
async function findProblems(
  context: RunContext,
  commits: readonly Commit[],
  head: string,
): Promise<{ problems: readonly Problem[]; config: VerifiedConfig }> {
  const { deps, worktree } = context;
  const problems: Problem[] = await conflictMarkerProblems(context, head);
  // 検証のコマンドより先に確かめる。検証のコマンドが作るファイル(出力やキャッシュ)は、
  // リポジトリが .gitignore で無視している前提とする。無視していなければ、毎回コミットしていない変更とみなされる。
  const clean = await deps.git.isClean(worktree);
  if (!clean) {
    problems.push({
      kind: "checks_failed",
      detail: "the worktree has uncommitted changes",
    });
  }
  // 初期設定のタスクは、エージェントが書いた設定を読み、そのコマンドを流す。
  let config: VerifiedConfig;
  if (context.config === null) {
    const setup = await findSetupProblems(context, head, clean, (found) =>
      runChecks(context, found.checks),
    );
    problems.push(...setup.problems);
    config = setup.config;
  } else {
    config = context.config;
    // 直しで compose のファイルを変えていれば、起こし直す。起こせなければ、検証は流さずに、直させる。
    const failed = await findFailedService(context.usage, context.config);
    problems.push(
      ...(failed === undefined
        ? await runChecks(context, config.checks)
        : [serviceProblem(failed)]),
    );
  }
  problems.push(...signatureProblems(context, commits));
  return { problems, config };
}

// 署名のないコミットを探す。直させる署名は、この実行のものだけを示す。
// 署名は利用者が決めた文なので、直させる文では、区切りの中だけで渡す。
function signatureProblems(
  context: RunContext,
  commits: readonly Commit[],
): Problem[] {
  const accepted = acceptedSignatures(context);
  const unsigned = commits
    .filter((commit) => !hasAnyCommitSignature(commit.message, accepted))
    .map((commit) => commit.sha.slice(0, SHORT_SHA_LENGTH))
    .join(", ");
  if (unsigned === "") return [];
  const signature = commitSignatureOf(context.run);
  return [
    {
      kind: "missing_trailer",
      // 署名は、改行を `\n` と書いた1行にする。詳細の末尾だけを出す所(`afktory show`)で、前に並ぶ検証の出力を押し出さないため。
      // 端末の幅で切れても、足りないコミットが残るよう、SHA を先に書く。
      detail: `commits without the commit signature: ${unsigned} (the signature: ${JSON.stringify(signature)})`,
      fix: {
        detail: `commits without the commit signature: ${unsigned}. End the message of each of them with every line in the commit-signature tag below, as whole lines, in the same order, with no other line between them`,
        signature,
      },
    },
  ];
}

// 検証を通す署名。実行を始めたときに記録した、その実行の署名である。
// 続きの実行の範囲は、止まる前の実行のコミットを含む。止まっている間に設定が変わっても通るよう、同じ作業のフォルダの前の実行の署名も通す。
// 修正の実行の範囲は、自分が足したコミットだけなので、前の実行の署名は通さない。
function acceptedSignatures(context: RunContext): readonly string[] {
  const { deps, run, runKind } = context;
  const own = commitSignatureOf(run);
  if (runKind.kind !== "continuation") return [own];
  const owner = workTreeOwnerId(run);
  const earlier = deps.runs
    .listByWorkItem(run.workItemId)
    .filter(
      (other) =>
        other.attempt < run.attempt &&
        !isRevision(other) &&
        workTreeOwnerId(other) === owner,
    );
  return [own, ...earlier.map(commitSignatureOf)];
}

// 検証のコマンドを順に流す。整形の検証が通らなくても続け、整形でない検証が最初に通らなかったところで止める。
// 整形の失敗は、後ろの検証の失敗を隠すので、続けて流し、まとめて直させる。
async function runChecks(
  context: RunContext,
  checks: VerifiedConfig["checks"],
): Promise<readonly Problem[]> {
  const problems: Problem[] = [];
  for (const check of checks) {
    const result = await context.usage.runCommand(check.run);
    if (result.ok) continue;
    const format = check.kind === "format";
    problems.push({
      kind: "checks_failed",
      detail: `check ${check.name} failed:`,
      check: { name: check.name, output: outputTail(result.output) },
      ...(format ? { format } : {}),
    });
    if (!format) break;
  }
  return problems;
}
