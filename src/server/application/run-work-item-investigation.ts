import type { RepoConfig } from "@/server/application/ports/repo-config";
import { readConfigText } from "@/server/application/read-config-text";
import { askInForm } from "@/server/application/run-work-item-answer";
import { concludeReported } from "@/server/application/run-work-item-conclude";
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
import { withFailedPreparation } from "@/server/application/run-work-item-prompts";
import { auditProposalListLines } from "@/server/domain/audit-proposal-list";
import {
  type InvestigationReport,
  unstructuredInvestigationReport,
} from "@/server/domain/investigation";
import { proseOrNothing } from "@/server/domain/pr-text-answer";
import type { FailureKind } from "@/server/domain/run";

/**
 * 調査のタスクの、設定のファイルを読む。
 *
 * 調査は、設定のファイルを求めない。ないか、壊れていれば、設定なし(`setup` を流さない)で進める。
 * あれば、実装のタスクと同じく、`setup` を流す。調査は、コードを動かして確かめることがあるため。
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
    await readConfigText(flow.deps.git, flow.run.repository, sha),
  );
  flow.stop.check();
  return read.kind === "present" ? read.config : null;
}

/**
 * 調査の流れを進める。調べ、報告を書かせ、確認待ちで終える。
 *
 * 2つの段階に分ける。
 * - 調査(`implementing`): 実装と同じ道具と許可で、エージェントに調べさせる。コミットも push もさせない
 * - 報告(`reporting`): 調査報告を決まった形(`InvestigationReportFormat`)で書かせる。監査では、指摘が番号を選ぶ、いまある提案の一覧も渡す
 *
 * 報告は、続けるセッションのキャッシュを読めるときは、調査と同じ道具で、呼び出しを断り、`json` の囲み1つの文で書かせる。読めないときは、道具を渡さず、形に沿った結果で書かせる(`askInForm`)。
 * 報告は、終えるまで保存しない。報告で止まった実行は、再開したときに、調査を頼み直さず、報告だけを頼み直す。
 * 形に沿わない答えは、同じ渡し方で、1回だけ頼み直す。それでも形に沿わなければ、平文を結論に入れた報告にする(`unstructuredInvestigationReport`)。
 * 形に沿った結果で答えさせたときの平文は、報告の起動の最後の文、調査の最後の文の順に使う。
 * 文で答えさせたときの平文は、調査の最後の文、報告の起動の最後の文の順に使う。ただし、報告の起動の最後の文は、囲みの行か JSON の始まりに見える行が1つでもあれば、全体を使わない(`proseOrNothing`)。囲みの中の JSON も、囲みのない JSON も、結論に載せないため。
 * どれも空なら、失敗(`no_result`)にする。失敗の詳細に、エージェントの出力は入れない。
 *
 * @param context 準備を終えた実行。
 * @param prompt 最初に頼む仕事の文を作る関数。続きから進めるときは呼ばない。
 */
export async function investigate(
  context: RunContext,
  prompt: () => string | Promise<string>,
): Promise<void> {
  const { phase } = context.run;
  let workText: string | undefined;
  if (phase !== "reporting") {
    setPhase(context, "implementing");
    const asked =
      phase === "preparing" || context.usage.sessionId() === null
        ? await prompt()
        : INVESTIGATION_CONTINUE_PROMPT;
    const worked = await context.session.work(
      withFailedPreparation(
        asked,
        context.failedPreparation ?? [],
        () => context.deps.ids.generate(),
        "investigation",
      ),
      "build",
    );
    workText = worked.resultText;
  }
  setPhase(context, "reporting");
  const written = await writeReport(context, workText);
  await concludeReported(context, { report: written.report }, written.note);
}

// 報告の起動の失敗のうち、調べた結果を捨てずに、調査の文で終えてよいもの。
// 利用の上限は一時停止にして再開で頼み直すので、含めない。拡張のファイルの食い違いは、守りの失敗なので、含めない。
const REPORT_FALLBACK_NOTES: Readonly<Partial<Record<FailureKind, string>>> = {
  budget_exceeded: "the report call used up the budget",
  time_exceeded: "the report call used up the time limit",
  agent_error: "the report call failed",
  sandbox_failed: "the sandbox failed during the report call",
};

// 監査の報告に添える、いまある提案の一覧。頼む時点の全件を読む。監査でない調査では、何も添えない。
// 頼み直しは、同じセッションで頼むので、一覧は、もうセッションの中にある。
function proposalLines({ deps, item }: RunContext): readonly string[] {
  return item.source === "audit"
    ? auditProposalListLines(deps.auditProposals.known(), () =>
        deps.ids.generate(),
      )
    : [];
}

// 報告を書かせる。決まった形の報告を得るか、平文の報告にするか、失敗にする。
// 報告の起動が、予算か時間の上限に達するか、エージェントの誤りか VM の失敗で終わったときは、平文があれば、それを結論に入れて終える。
// 調べた作業を、報告の起動の失敗で捨てないため。
// 平文は、形に沿った結果で答えさせたときは、報告の起動の最後の文、調査の最後の文の順に使う。
// 文で答えさせたときは、調査の最後の文、報告の起動の最後の文の順に使う。
// 終えたことの印(`note`)は、エージェントの文を含まない決まった文にする。
async function writeReport(
  context: RunContext,
  workText: string | undefined,
): Promise<{ report: InvestigationReport; note?: string }> {
  const { investigationReport: format } = context.deps;
  let plain: string | undefined;
  // 文で答えさせた(`text`)かどうか。平文の使い方が変わる。
  let inText = false;
  // 平文の候補を、使いたい順に並べる。
  const sources = () => (inText ? [workText, plain] : [plain, workText]);
  const ask = async (retry: boolean) => {
    const answered = await askInForm(context.session, {
      prompt: async (form) =>
        reportPrompt(retry, form, retry ? [] : proposalLines(context)),
      jsonSchema: format.jsonSchema,
      purpose: "build",
    });
    inText = answered.form === "text";
    return {
      report: format.parse(answered.value),
      // 文で答えさせた答えの文は、`json` の囲みを含む。囲みも JSON もない文だけを、平文にする。
      resultText: inText
        ? proseOrNothing(answered.resultText)
        : answered.resultText,
    };
  };
  try {
    const first = await ask(false);
    let report = first.report;
    plain = first.resultText;
    if (report === undefined) {
      const second = await ask(true);
      report = second.report;
      // 平文は、新しい答えを先に使う。
      plain =
        second.resultText.trim() === "" ? first.resultText : second.resultText;
    }
    const result = report ?? unstructuredInvestigationReport(sources());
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
        : unstructuredInvestigationReport(sources());
    if (note === undefined || fallback === undefined) throw error;
    return {
      report: fallback,
      note: `${note}; the text of the investigation is the report`,
    };
  }
}
