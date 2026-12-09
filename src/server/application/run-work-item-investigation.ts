import type { RepoConfig } from "@/server/application/ports/repo-config";
import type { RunChanges } from "@/server/application/ports/run-repository";
import {
  type RunContext,
  RunFailure,
  setPhase,
} from "@/server/application/run-work-item-context";
import type { RunFlow } from "@/server/application/run-work-item-flow";
import { reportPrompt } from "@/server/application/run-work-item-investigation-prompts";
import { CONTINUE_PROMPT } from "@/server/application/run-work-item-prompts";
import { CONFIG_PATH } from "@/server/domain/config-rules";
import {
  type InvestigationReport,
  unstructuredInvestigationReport,
} from "@/server/domain/investigation";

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
 * 調査の流れを進める。調べ、報告を書かせ、結果確認待ちで終える。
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
        : CONTINUE_PROMPT,
    );
    workText = worked.resultText;
  }
  setPhase(context, "reporting");
  const { investigationReport: format } = context.deps;
  const first = await context.session.answer(
    reportPrompt(false),
    format.jsonSchema,
  );
  let report = format.parse(first.structuredOutput);
  let plain = first.resultText;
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
  await conclude(context, result);
}

// 報告を書いて終える。次の順に行う。
// 1. 作業のフォルダに、コミットか編集が残っていれば、差分を patch に残す。ローカルにだけ残し、push はしない
// 2. 実行の成功と、調査報告と、作業項目の進行中から結果確認待ちへの移り変わりを、1つのトランザクションで書く
// 3. 作業のフォルダと、ローカルのブランチを消す。消せなければ、片付けの予定に残す
// 2 に入る前に止められた流れは、何も書かずに抜ける。2 の後は、止められない。
async function conclude(
  context: RunContext,
  report: InvestigationReport,
): Promise<void> {
  const { deps, run, stop, worktree, base } = context;
  stop.check();
  if (
    (await deps.git.commitsSince(worktree, base)).length > 0 ||
    !(await deps.git.isClean(worktree))
  ) {
    await deps.git.writePatch(
      worktree,
      base,
      `${deps.dirs.runs}/${run.id}/changes.patch`,
    );
  }
  // ここから書き終えるまで、一時停止と中止を受けない。報告を書いた後に、作業項目を止めないため。
  stop.enterCritical();
  const finishedAt = deps.clock.now();
  const succeeded: RunChanges = {
    result: "succeeded",
    report,
    finishedAt,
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
    })
  ) {
    deps.runs.update(run.id, {
      ...succeeded,
      failureDetail: "work item moved before the report was written",
    });
  }
  // 報告は書いてあるので、片付けに失敗しても、実行は成功のまま残す。
  try {
    await deps.git.removeWorktree(run.repository, worktree, run.branch);
  } catch {
    deps.cleanups.schedule({
      runId: run.id,
      repository: run.repository,
      branch: run.branch,
      removeRunFolder: false,
      dueAtMs: deps.clock.now().getTime(),
    });
  }
}
