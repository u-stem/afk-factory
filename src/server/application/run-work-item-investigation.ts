import type { RepoConfig } from "@/server/application/ports/repo-config";
import type { RunCleanup } from "@/server/application/ports/run-cleanup-repository";
import type { RunChanges } from "@/server/application/ports/run-repository";
import {
  type RunContext,
  RunFailure,
  setPhase,
} from "@/server/application/run-work-item-context";
import type { RunFlow } from "@/server/application/run-work-item-flow";
import {
  INVESTIGATION_CONTINUE_PROMPT,
  reportPrompt,
} from "@/server/application/run-work-item-investigation-prompts";
import { CONFIG_PATH } from "@/server/domain/config-rules";
import {
  type InvestigationReport,
  unstructuredInvestigationReport,
} from "@/server/domain/investigation";
import type { FailureKind } from "@/server/domain/run";

/**
 * 調査の項目の、設定のファイルを読む。
 *
 * 調査は、設定のファイルを求めない。ないか、壊れていれば、設定なし(`setup` を流さない)で進める。
 * あれば、実装の項目と同じく、`setup` を流す。調査は、コードを動かして確かめることがあるため。
 *
 * @param flow 実行の流れ。
 * @param sha 設定を読むコミット。
 * @returns 設定。ないか、壊れていれば null。
 */
export async function readOptionalConfig(
  flow: RunFlow,
  sha: string,
): Promise<RepoConfig | null> {
  const read = flow.deps.parseRepoConfig(
    await flow.deps.git.readFile(flow.run.repository, sha, CONFIG_PATH),
  );
  flow.stop.check();
  return read.kind === "present" ? read.config : null;
}

/**
 * 調査の流れを進める。調べ、報告を書かせ、確認待ちで終える。
 *
 * 2つの段階に分ける。
 * - 調査(`implementing`): 実装と同じ道具と許可で、エージェントに調べさせる。コミットも push もさせない
 * - 報告(`reporting`): 道具を渡さずに、調査報告を決まった形(`InvestigationReportFormat`)で書かせる
 *
 * 報告は、終えるまで保存しない。報告で止まった実行は、再開したときに、調査を頼み直さず、報告だけを頼み直す。
 * 形に沿わない答えは、1回だけ頼み直す。それでも形に沿わなければ、平文を結論に入れた報告にする(`unstructuredInvestigationReport`)。
 * 平文は、報告の起動の最後の文、調査の最後の文の順に使う。
 * どれも空なら、失敗(`no_result`)にする。失敗の詳細に、エージェントの出力は入れない。
 *
 * @param context 準備を終えた実行。
 * @param task 最初に頼む仕事の文を作る関数。続きから進めるときは呼ばない。
 */
export async function investigate(
  context: RunContext,
  task: () => string,
): Promise<void> {
  const { phase } = context.run;
  let workText: string | undefined;
  if (phase !== "reporting") {
    setPhase(context, "implementing");
    const worked = await context.session.work(
      phase === "preparing" || context.usage.sessionId() === null
        ? task()
        : INVESTIGATION_CONTINUE_PROMPT,
    );
    workText = worked.resultText;
  }
  setPhase(context, "reporting");
  const written = await writeReport(context, workText);
  await conclude(context, written.report, written.note);
}

// 報告の起動の失敗のうち、調べた結果を捨てずに、調査の文で終えてよいもの。
// 利用の上限は一時停止にして再開で頼み直すので、含めない。拡張のファイルの食い違いは、守りの失敗なので、含めない。
const REPORT_FALLBACK_NOTES: Readonly<Partial<Record<FailureKind, string>>> = {
  budget_exceeded: "the report call used up the budget",
  time_exceeded: "the report call used up the time limit",
  agent_error: "the report call failed",
};

// 報告を書かせる。決まった形の報告を得るか、平文の報告にするか、失敗にする。
// 報告の起動が、予算か時間の上限に達するか、エージェントの誤りで終わったときは、平文があれば、それを結論に入れて終える。
// 調べた作業を、報告の起動の失敗で捨てないため。平文は、報告の起動の最後の文、調査の最後の文の順に使う。
// 終えたことの印(`note`)は、エージェントの文を含まない決まった文にする。
async function writeReport(
  context: RunContext,
  workText: string | undefined,
): Promise<{ report: InvestigationReport; note?: string }> {
  const { investigationReport: format } = context.deps;
  let plain: string | undefined;
  try {
    const first = await context.session.answer(
      reportPrompt(false),
      format.jsonSchema,
    );
    let report = format.parse(first.structuredOutput);
    plain = first.resultText;
    if (report === undefined) {
      const second = await context.session.answer(
        reportPrompt(true),
        format.jsonSchema,
      );
      report = format.parse(second.structuredOutput);
      // 平文は、新しい答えを先に使う。
      plain =
        second.resultText.trim() === "" ? first.resultText : second.resultText;
    }
    const result = report ?? unstructuredInvestigationReport([plain, workText]);
    if (result === undefined) {
      throw new RunFailure("no_result", "the agent wrote no result");
    }
    return { report: result };
  } catch (error) {
    const note =
      error instanceof RunFailure
        ? REPORT_FALLBACK_NOTES[error.kind]
        : undefined;
    const fallback =
      note === undefined
        ? undefined
        : unstructuredInvestigationReport([plain, workText]);
    if (note === undefined || fallback === undefined) throw error;
    return {
      report: fallback,
      note: `${note}; the text of the investigation is the report`,
    };
  }
}

// 報告を書いて終える。次の順に行う。
// 1. 作業のフォルダに、コミットか編集が残っていれば、差分を patch に残す。ローカルにだけ残し、push はしない
// 2. 実行の成功と、調査報告と、作業項目の進行中から確認待ちへの移り変わりと、作業のフォルダの片付けの予定を、1つのトランザクションで書く
// 3. 作業のフォルダと、ローカルのブランチを消す。消せたら、片付けの予定を取り出す。消せなければ、予定が残り、片付けの回が消す
// 2 の後に落ちても、片付けの予定が残るので、作業のフォルダは、片付けの回が消す。
// 2 に入る前に止められた流れは、何も書かずに抜ける。2 の後は、止められない。
async function conclude(
  context: RunContext,
  report: InvestigationReport,
  note: string | undefined,
): Promise<void> {
  const { deps, run, stop, worktree, base } = context;
  stop.check();
  // ブランチの先頭を SHA で1回読み、その SHA から、参照のない一時のリポジトリでコミットを数える。
  const tip = await deps.git.branchHead(worktree, run.branch);
  const committed =
    tip !== undefined &&
    (await deps.git.commitsBetween(run.repository, base, tip)).length > 0;
  if (committed || !(await deps.git.isClean(worktree))) {
    await deps.git.writePatch(
      worktree,
      base,
      `${deps.dirs.runs}/${run.id}/changes.patch`,
    );
  }
  // ここから書き終えるまで、一時停止と中止を受けない。報告を書いた後に、作業項目を止めないため。
  stop.enterCritical();
  const finishedAt = deps.clock.now();
  // 状態と同じトランザクションで書く。状態を移した後、消す前に落ちても、作業のフォルダとブランチが、片付けの回で消えるようにするため。
  const cleanup: RunCleanup = {
    runId: run.id,
    repository: run.repository,
    branch: run.branch,
    removeRunFolder: false,
    dueAtMs: finishedAt.getTime(),
  };
  // 報告の起動が失敗して、調査の文で終えたときは、そのことを実行に残す。成功の実行の `failureDetail` は、画面に出さない記録である。
  const succeeded: RunChanges = {
    result: "succeeded",
    report,
    finishedAt,
    ...(note === undefined ? {} : { failureDetail: note }),
  };
  // 実行と作業項目は、1つのトランザクションで移す。間で止まると、報告を持つ実行だけが終わり、作業項目が進行中のまま残るため。
  // 作業項目が先に動かされていれば、報告は実行に残し、そのことだけを書く。
  if (
    !deps.workItems.setStatus(run.workItemId, "running", "reported", {
      at: finishedAt,
      actor: "factory",
      reason: "reported",
      runId: run.id,
      run: succeeded,
      cleanup: { kind: "schedule", cleanup },
    })
  ) {
    deps.runs.update(run.id, {
      ...succeeded,
      failureDetail: [note, "work item moved before the report was written"]
        .filter((line) => line !== undefined)
        .join("\n\n"),
    });
    // 状態が移らなかったので、予定は書かれていない。ここで足す。
    deps.cleanups.schedule(cleanup);
  }
  // 報告は書いてあるので、片付けに失敗しても、実行は成功のまま残す。消せなければ、予定が残り、片付けの回がまた試す。
  try {
    await deps.git.removeWorktree(run.repository, worktree, run.branch);
    deps.cleanups.take(run.id);
  } catch {
    // 予定を残す。
  }
}
