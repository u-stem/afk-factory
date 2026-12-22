import { mutationReportPath } from "@/server/application/run-paths";
import {
  leftOf,
  type RunContext,
  RunFailure,
} from "@/server/application/run-work-item-context";
import { isAt, putBack } from "@/server/application/run-work-item-worktree";
import {
  type ChangedLines,
  changedLinesOf,
} from "@/server/domain/changed-lines";
import {
  chooseSurvivors,
  hasTimeForMutationTest,
  type Mutant,
  MUTATION_TEST_LIMITS,
  type MutationTestReason,
  type SurvivingMutant,
  survivingMutantOf,
  type Survivors,
} from "@/server/domain/mutation-test";

// 元のコードを切り出すために読む、1つのファイルの大きさの上限(バイト)。
const SOURCE_MAX_BYTES = 10 * 1024 * 1024;

// 戻すのに失敗したときの、失敗の詳細に書く句。
const AFTER_COMMAND = "the mutation test command";

// 作業のフォルダを、検証済みのコミットに揃える。
// コマンドが `.git` を壊すと、状態を読むこと自体が失敗する。そのときも、戻すことを試み、戻せなければ失敗にする。
async function settleWorktree(
  context: RunContext,
  head: string,
): Promise<void> {
  let settled = false;
  try {
    settled = await isAt(context, head);
  } catch (error) {
    context.stop.check();
    context.deps.logError(
      `Failed to read the worktree of run ${context.run.id} after the mutation test command:`,
      error,
    );
  }
  if (!settled) await putBack(context, head, AFTER_COMMAND);
}

/**
 * ミューテーションテストのコマンドの途中で止まった実行を片づける。
 *
 * コマンドを流す前に、途中の行を書く。一時停止かサーバーの再起動で、途中のまま残った行が、対象である。
 * 検証を流す前に呼ぶ。コマンドが残したコミットや変更を、実装の変更として扱わないため。
 * 作業のフォルダを、検証したコミットに戻してから、行を消す。レビューの記録がないので、次の入口が、コマンドを流し直す。
 *
 * @param context 準備を終えた実行。
 */
export async function settleInterruptedMutation(
  context: RunContext,
): Promise<void> {
  const { deps, run } = context;
  for (const test of deps.mutationTests.listByRun(run.id)) {
    if (test.state !== "started") continue;
    await settleWorktree(context, test.headSha);
    deps.mutationTests.dropStarted(run.id, test.headSha);
  }
}

// 変えた行を求め、前の報告を消す。どちらかに失敗したら、流さない理由を返す。
async function prepare(
  context: RunContext,
  head: string,
  reportPath: string,
): Promise<ChangedLines | MutationTestReason> {
  const { deps, run } = context;
  let changed: ChangedLines;
  try {
    changed = changedLinesOf(
      await deps.git.textDiff(run.repository, context.configSha, head),
    );
  } catch (error) {
    context.stop.check();
    deps.logError(
      `Failed to read the diff for the mutation test of run ${run.id}:`,
      error,
    );
    return "diff_unreadable";
  }
  try {
    await deps.mutationReport.clear(reportPath);
  } catch (error) {
    context.stop.check();
    deps.logError(
      `Failed to clear the mutation report of run ${run.id}:`,
      error,
    );
    return "report_unreadable";
  }
  context.stop.check();
  return changed;
}

// コマンドを流す。時間切れで止めたかを返す。終了コードは見ない。生き残りがあると 0 以外で終わる道具が多いため。
async function runInTime(
  context: RunContext,
  command: string,
  reportPath: string,
): Promise<boolean> {
  try {
    const result = await context.usage.runCommand(command, {
      timeoutMs: MUTATION_TEST_LIMITS.capMs,
      env: {
        AFK_MUTATION_BASE: context.configSha,
        AFK_MUTATION_REPORT: reportPath,
      },
    });
    return result.timedOut !== true;
  } catch (error) {
    // 流した後に、実行の時間が尽きた。ここで投げると、作業のフォルダを戻せない。残りがないことは、次の起動の前の確かめが見つける。
    if (error instanceof RunFailure && error.kind === "time_exceeded") {
      return false;
    }
    throw error;
  }
}

// 選んだ変異に、検証したコミットの元のコードを付ける。作業のフォルダは、コマンドが触れたので読まない。
async function withOriginals(
  context: RunContext,
  head: string,
  chosen: readonly Mutant[],
): Promise<readonly SurvivingMutant[]> {
  const { deps, run } = context;
  const sources = new Map<string, readonly string[]>();
  for (const path of new Set(chosen.map((mutant) => mutant.path))) {
    try {
      const read = await deps.git.readTreeFile(
        run.repository,
        head,
        path,
        SOURCE_MAX_BYTES,
      );
      if (read.kind === "text") sources.set(path, read.text.split("\n"));
    } catch (error) {
      // 元のコードがなくても、場所と置き換えの文は渡せる。
      deps.logError(
        `Failed to read the code of a surviving mutant of run ${run.id}:`,
        error,
      );
    }
    context.stop.check();
  }
  return chosen.map((mutant) =>
    survivingMutantOf(mutant, sources.get(mutant.path)),
  );
}

// 結果のない記録を書く。同じコミットの記録があれば、置き換える。コマンドの出力と報告の中身は、残さない。
function recordNoResult(
  context: RunContext,
  head: string,
  reason: MutationTestReason,
): void {
  const { deps, run } = context;
  deps.mutationTests.save({
    runId: run.id,
    headSha: head,
    createdAt: deps.clock.now(),
    state: "finished",
    outcome: "no_result",
    reason,
    mutantCount: null,
    handedCount: null,
  });
  deps.log(
    `The mutation test of run ${run.id} has no result: reason=${reason}`,
  );
}

/**
 * PR 前のレビューをしないので、ミューテーションテストを流さないことを記録する。
 *
 * 前の入口が流した後、レビューの記録を書く前に止まっていれば、その結果を置き換える。生き残りを読んだレビューは、終わっていないため。
 *
 * @param context 検証を通った実行。設定に `mutation` がなければ、何も記録しない。
 * @param head 検証した先頭のコミット。
 */
export function recordReviewNotRun(context: RunContext, head: string): void {
  if (context.config?.mutation === undefined) return;
  recordNoResult(context, head, "review_not_run");
}

/**
 * リポジトリの設定の `mutation` のコマンドを1回流し、変えた行の、生き残った変異を返す。
 *
 * PR 前のレビューの直前に呼ぶ。流せなくても、報告を読めなくても、理由を記録して進む。
 * コマンドには、差分の起点を `AFK_MUTATION_BASE` で、報告を書くファイルの絶対パスを `AFK_MUTATION_REPORT` で渡す。
 * 流した後は、報告を読む前に、作業のフォルダを検証したコミットに戻す。戻せなければ、実行を失敗(`publish_failed`)にする。
 * 時間切れのときは、報告が書かれていても読まない。書きかけかもしれないため。
 * 一時停止と中止は、止めずに通す。途中の行は残り、次の入口が片づける(`settleInterruptedMutation`)。
 *
 * @param context 検証を通った実行。
 * @param head 検証した先頭のコミット。
 * @returns 生き残った変異。設定にコマンドがないか、結果がなければ undefined。
 */
export async function runMutationTest(
  context: RunContext,
  head: string,
): Promise<Survivors | undefined> {
  const { deps, run } = context;
  const command = context.config?.mutation?.run;
  if (command === undefined) return undefined;
  const base = { runId: run.id, headSha: head, createdAt: deps.clock.now() };
  const giveUp = (reason: MutationTestReason) => {
    recordNoResult(context, head, reason);
    return undefined;
  };
  if (!hasTimeForMutationTest(leftOf(() => context.usage.timeLeft()))) {
    return giveUp("time_short");
  }
  const reportPath = mutationReportPath(deps.dirs, run.id);
  const changed = await prepare(context, head, reportPath);
  if (typeof changed === "string") return giveUp(changed);
  deps.mutationTests.save({ ...base, state: "started" });
  const inTime = await runInTime(context, command, reportPath);
  await settleWorktree(context, head);
  if (!inTime) return giveUp("timed_out");
  const report = await deps.mutationReport.read(reportPath);
  context.stop.check();
  switch (report.kind) {
    case "missing":
      return giveUp("no_report");
    case "invalid":
      return giveUp("report_invalid");
    case "unreadable":
      return giveUp("report_unreadable");
    case "report":
      break;
  }
  const { total, chosen, omitted } = chooseSurvivors(report.mutants, changed);
  const mutants = await withOriginals(context, head, chosen);
  deps.mutationTests.save({
    ...base,
    state: "finished",
    outcome: "reported",
    reason: null,
    mutantCount: total,
    handedCount: mutants.length,
  });
  return { mutants, omitted };
}
