// 1回のレビュー。本番の PR 前のレビュー(`src/server/application/run-work-item-pre-review.ts` の `review`)と、同じ起動の並びにする。

import type { AgentModelAlias } from "@/server/domain/agent-model";
import { readOnlyExpected } from "@/server/domain/extension";
import { parseJsonAnswer } from "@/server/domain/pr-text-answer";
import { PRE_PR_REVIEW_LIMITS } from "@/server/domain/pre-pr-review";

import { type BenchAgent, launch, totalCostOf } from "./agent";
import { type PromptSource, readFindings } from "./arm";
import type { Finding } from "./arm-messages";
import { addLaunch, NO_COST, type SessionCost } from "./budget";
import type { PreparedProblem } from "./prepare";

/** レビューに渡すもの。 */
export type ReviewInput = {
  readonly source: PromptSource;
  readonly prepared: PreparedProblem;
  readonly model: AgentModelAlias | null;
  /** レビューを頼む文。 */
  readonly prompt: string;
  /** 報告を頼む文。初回と、頼み直しの順。 */
  readonly reports: readonly [string, string];
  /** エージェントの出力を書くファイル。 */
  readonly logFile: string;
};

/** レビューの結果。 */
export type ReviewResult = {
  /** 指摘。報告を得られなければ null。 */
  readonly findings: readonly Finding[] | null;
  /** 報告を得られなかった理由。得られれば null。 */
  readonly reason: string | null;
  readonly cost: SessionCost;
  /** 作業のフォルダと、渡したパッチの外を読んだ数。 */
  readonly outsideReads: number;
  /** 中か外かを確かめられなかった数。形を読めない行と、知らない道具の呼び出しを含む。 */
  readonly unconfirmedReads: number;
  /** 動いたモデルの完全な名前。 */
  readonly models: readonly string[];
  /** 利用の上限に達したか。 */
  readonly usageLimited: boolean;
};

/**
 * 変更を1回レビューさせ、報告を読む。
 *
 * 読む起動の後に、同じセッションを続けて、道具の呼び出しを断ったまま、報告を文で書かせる。形が違えば、1回だけ頼み直す。
 *
 * @param agent エージェントを起こすもの。
 * @param input レビューに渡すもの。
 */
export async function review(
  agent: BenchAgent,
  input: ReviewInput,
): Promise<ReviewResult> {
  const { source, prepared, model, prompt, reports, logFile } = input;
  let cost = NO_COST;
  let elapsedMs = 0;
  let outsideReads = 0;
  let unconfirmedReads = 0;
  const models = new Set<string>();
  const finish = (
    result: Pick<ReviewResult, "findings" | "reason">,
    usageLimited = false,
  ): ReviewResult => ({
    ...result,
    cost,
    outsideReads,
    unconfirmedReads,
    models: [...models],
    usageLimited,
  });
  const start = async (text: string, resumeSessionId: string | null) => {
    const budgetUsd = PRE_PR_REVIEW_LIMITS.capUsd - cost.costUsd;
    const timeoutMs = PRE_PR_REVIEW_LIMITS.capMs - elapsedMs;
    if (budgetUsd <= 0) return "budget_exceeded";
    if (timeoutMs <= 0) return "timed_out";
    const outcome = await launch(agent, {
      cwd: prepared.cwd,
      prompt: text,
      expected: {
        ...readOnlyExpected(agent.extensions.expected),
        mcpServers: [],
      },
      model,
      budgetUsd,
      timeoutMs,
      resumeSessionId,
      persistSession: true,
      jsonSchema: null,
      readOnly: true,
      // 報告の起動は、道具の一覧を変えずに、呼び出しだけを断る。続けるセッションのキャッシュを読むため。
      ...(resumeSessionId === null
        ? { readableFiles: [prepared.patchPath] }
        : { denyToolCalls: true }),
      logFile,
    });
    cost = addLaunch(cost, totalCostOf(outcome), budgetUsd);
    elapsedMs += outcome.durationMs;
    outsideReads += outcome.readAudit?.outside ?? 0;
    unconfirmedReads +=
      (outcome.readAudit?.unconfirmed ?? 0) + (outcome.readAudit?.unknown ?? 0);
    for (const name of outcome.usedModels ?? []) models.add(name);
    return outcome;
  };
  // 終わらなかった起動の、理由。
  const failed = (
    outcome: Exclude<Awaited<ReturnType<typeof start>>, { kind: "completed" }>,
  ) => {
    if (typeof outcome === "string") {
      return finish({ findings: null, reason: outcome });
    }
    const detail =
      outcome.kind === "extension_mismatch"
        ? outcome.mismatches.join("; ")
        : outcome.detail;
    return finish(
      { findings: null, reason: `${outcome.kind}: ${detail}` },
      outcome.kind === "usage_limited",
    );
  };

  const read = await start(prompt, null);
  if (typeof read === "string" || read.kind !== "completed") {
    return failed(read);
  }
  for (const report of reports) {
    const outcome = await start(report, read.sessionId);
    if (typeof outcome === "string" || outcome.kind !== "completed") {
      return failed(outcome);
    }
    let findings: readonly Finding[] | null;
    try {
      findings = await readFindings(
        source,
        parseJsonAnswer(outcome.resultText) ?? null,
        prepared.problem.head,
      );
    } catch (error) {
      // 読む子の1回の失敗で、比較の全体と、この回の費用の記録を失わないようにする。
      return finish({
        findings: null,
        reason: `the report could not be read: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
    if (findings !== null) return finish({ findings, reason: null });
  }
  return finish({ findings: null, reason: "the report was not in the form" });
}
