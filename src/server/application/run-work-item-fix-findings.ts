import { readCiLinks } from "@/server/application/held-ci-files";
import { askInForm } from "@/server/application/run-work-item-answer";
import {
  type AgentSession,
  type RunContext,
  RunFailure,
  SessionCapReached,
} from "@/server/application/run-work-item-context";
import {
  findingAnswersPrompt,
  fixFindingsPrompt,
} from "@/server/application/run-work-item-fix-findings-prompts";
import {
  type Verified,
  verifyWithFixes,
} from "@/server/application/run-work-item-verify";
import { scanCommits } from "@/server/application/scan-before-push";
import { isCiFile } from "@/server/domain/ci-files";
import {
  decisionsOf,
  PRE_PR_FIX_LIMITS,
  type PrePrFindingDraft,
  prePrFixSkipReason,
  type PrePrFixStopReason,
} from "@/server/domain/pre-pr-review-fix";
import type { ReviewFinding } from "@/server/domain/pull-request-review";
import type { FailureKind } from "@/server/domain/run";
import { FIXING_FINDINGS_LAUNCH } from "@/server/domain/work-log";

// 指摘ごとの答えを頼む回数。1回目が決まった形でなければ、もう1回だけ頼む。
const MAX_ASKS = 2;

// 直した後の検証で、直させてよい数える直しの回数。1回だけである(#216 の、終わらない見直しを避けるため)。
const VERIFY_FIXES = 1;

// 実行の金額と時間の残り。使い切っていれば、数えるものが投げる失敗を、0 に読み替える。残りがないことの判断は、直しを始めない理由に使う。
function leftOf(read: () => number): number {
  try {
    return read();
  } catch (error) {
    if (error instanceof RunFailure) return 0;
    throw error;
  }
}

// 実行が、いままでに使った金額と時間。直しの費用は、始める前との差で数える。
function spentOf(context: RunContext): {
  readonly costUsd: number;
  readonly activeMs: number;
} {
  const row = context.deps.runs.findById(context.run.id) ?? context.run;
  return { costUsd: row.costUsd, activeMs: row.activeMs };
}

// 失敗の種類から、直しの理由を決める。
// 上限は上限、エージェントの起動の失敗はエージェントの失敗、ほかは、直した後の検証が通らなかった(検証の種類)ものとする。
function reasonOfKind(kind: FailureKind): PrePrFixStopReason {
  switch (kind) {
    case "budget_exceeded":
    case "time_exceeded":
      return "run_limit";
    case "agent_error":
    case "extension_mismatch":
      return "agent_error";
    default:
      return "verification_failed";
  }
}

// 起動の例外のうち、コミットを残さずに進めるもの。実行の上限か、直しの上限か、エージェントの誤り。
// 一時停止、中止、利用の上限などは、undefined を返し、呼ぶ側が、そのまま通す。
function stopReasonOf(error: unknown): PrePrFixStopReason | undefined {
  if (error instanceof SessionCapReached) {
    return error.limit === "budget" ? "budget_cap" : "time_cap";
  }
  if (error instanceof RunFailure) return reasonOfKind(error.kind);
  return undefined;
}

// 作業のフォルダを、検証済みのコミットに戻す。コミットも、変更も、新しいファイルも消える。
// 戻せなければ、作業のフォルダの状態を言えないので、PR を作らず、失敗にする。止めた後の失敗は、止めた側が書く。
async function putBack(context: RunContext, head: string): Promise<void> {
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
      "could not put the branch back to the verified commit after the fix of the review findings",
    );
  }
  context.stop.check();
}

// 作業のフォルダが、検証済みのコミットのまま、実行のブランチにいて、変更がないか。
async function isAt(context: RunContext, head: string): Promise<boolean> {
  const { deps, run } = context;
  const branch = await deps.git.currentBranch(context.worktree);
  const tip = await deps.git.branchHead(context.worktree, run.branch);
  const clean = await deps.git.isClean(context.worktree);
  context.stop.check();
  return branch === run.branch && tip === head && clean;
}

// 直しの後の、ブランチの状態。
// `moved`: ブランチを離れたか、検証したコミットの子孫でなくなった。`unchanged`: 検証したコミットのまま。`advanced`: 検証したコミットの上に、コミットが足された。
async function branchAfterFix(
  context: RunContext,
  head: string,
): Promise<"moved" | "unchanged" | "advanced"> {
  const { deps, run } = context;
  const branch = await deps.git.currentBranch(context.worktree);
  if (branch !== run.branch) return "moved";
  const tip = await deps.git.branchHead(context.worktree, run.branch);
  if (tip === undefined) return "moved";
  if (tip === head) return "unchanged";
  try {
    return (await deps.git.isAncestor(run.repository, head, tip))
      ? "advanced"
      : "moved";
  } catch (error) {
    context.stop.check();
    deps.logError(
      `Failed to read the history of the branch of run ${run.id} after the fix:`,
      error,
    );
    return "moved";
  }
}

// 直した後の検証と、直しのコミットだけの走査。通れば、検証した新しい先頭を返す。
// 直しのコミット(検証したコミットから、新しい先頭まで)が、CI のファイルを変えたか、秘密の値を持つか、走査できなければ、残さない。
async function checkFix(
  context: RunContext,
  verified: Verified,
  session: AgentSession,
): Promise<
  { readonly kept: Verified } | { readonly stopped: PrePrFixStopReason }
> {
  const { deps, run } = context;
  let checked: Verified;
  try {
    checked = await verifyWithFixes(context, {
      own: true,
      maxFixes: VERIFY_FIXES,
      session,
      label: FIXING_FINDINGS_LAUNCH,
    });
  } catch (error) {
    const reason = stopReasonOf(error);
    if (reason === undefined) throw error;
    return { stopped: reason };
  }
  context.stop.check();
  try {
    const changes = await deps.git.changesSince(
      run.repository,
      verified.head,
      checked.head,
    );
    context.stop.check();
    const links = await readCiLinks(
      deps.git,
      run.repository,
      context.configSha,
      context.base,
    );
    context.stop.check();
    if (changes.some((change) => isCiFile(change, links))) {
      return { stopped: "ci_files" };
    }
    const verdict = await scanCommits(deps.leaks, context.stop, {
      fullName: run.repository,
      from: verified.head,
      ignoreFrom: context.configSha,
      to: checked.head,
    });
    if (verdict.kind !== "clean") return { stopped: "leak" };
  } catch (error) {
    // 止める合図は、そのまま通す。ほかの失敗は、直しのコミットを確かめられなかったので、残さない。
    context.stop.check();
    deps.logError(
      `Failed to check the commits of the fix of the review findings of run ${run.id}:`,
      error,
    );
    return { stopped: "verification_failed" };
  }
  return { kept: { ...checked, fixCount: verified.fixCount } };
}

// 指摘ごとの答えを、決まった形で書かせる。形に沿わなければ、もう1回だけ頼む。2回とも沿わなければ undefined。
async function askAnswers(
  context: RunContext,
  session: AgentSession,
  findings: readonly ReviewFinding[],
): Promise<readonly PrePrFindingDraft[] | undefined> {
  const { deps } = context;
  const labels = findings.map((finding) => finding.label);
  for (let ask = 0; ask < MAX_ASKS; ask += 1) {
    const answered = await askInForm(session, {
      prompt: async (form) =>
        findingAnswersPrompt(findings.length, ask > 0, form),
      jsonSchema: deps.findingAnswers.jsonSchema,
      purpose: "text",
      label: FIXING_FINDINGS_LAUNCH,
    });
    const drafts = deps.findingAnswers.parse(answered.value, labels);
    if (drafts !== undefined) return drafts;
  }
  return undefined;
}

// 直しの試み。直す起動、答えを書かせる起動、ブランチの確かめ、直した後の検証の順に進める。
// 答えは、得られた時点で `state` に書く。後の段で上限に達しても、答えは残るため。
async function attempt(
  context: RunContext,
  verified: Verified,
  findings: readonly ReviewFinding[],
  state: { drafts: readonly PrePrFindingDraft[] | undefined },
): Promise<
  { readonly kept: Verified } | { readonly stopped: PrePrFixStopReason | null }
> {
  const { deps } = context;
  const session = context.cappedSession({
    budgetUsd: PRE_PR_FIX_LIMITS.capUsd,
    timeMs: PRE_PR_FIX_LIMITS.capMs,
  });
  await session.work(
    fixFindingsPrompt(findings, () => deps.ids.generate()),
    "build",
    FIXING_FINDINGS_LAUNCH,
  );
  state.drafts = await askAnswers(context, session, findings);
  if (state.drafts === undefined) return { stopped: "no_answer" };
  const claimsFix = state.drafts.some((draft) => draft.status === "fixed");
  switch (await branchAfterFix(context, verified.head)) {
    case "moved":
      return { stopped: "branch_moved" };
    case "unchanged":
      return { stopped: claimsFix ? "not_committed" : null };
    case "advanced":
      return checkFix(context, verified, session);
  }
}

/**
 * PR 前のレビューの途中で止まった、指摘の直しを片づける。
 *
 * 直しは、エージェントを起こす前に、途中の行を書く。一時停止かサーバーの再起動で、途中のまま残った行が、対象である。
 * 検証を流す前に呼ぶ。作業のフォルダに、直しのコミットや変更が残っていると、検証が、実装の直しとして直させてしまうため。
 *
 * - 作業のフォルダが、検証したコミットのままで、変更もなければ、途中の行を消す。何も直していないので、次の入口が、直しをやり直す
 * - コミットか変更が残っていれば、検証したコミットに戻し、直せなかった(`interrupted`)ことにして、行を終える。同じ指摘を、2回直さない
 *
 * @param context 実行。
 */
export async function settleInterruptedFix(context: RunContext): Promise<void> {
  const { deps, run } = context;
  const started = deps.prePrReviews
    .listFixesByRun(run.id)
    .filter((fix) => fix.state === "started");
  for (const fix of started) {
    if (await isAt(context, fix.headSha)) {
      deps.prePrReviews.dropStartedFix(run.id, fix.headSha);
      continue;
    }
    await putBack(context, fix.headSha);
    const review = deps.prePrReviews
      .listByRun(run.id)
      .find((one) => one.headSha === fix.headSha);
    const count = review?.report?.findings.length ?? 0;
    deps.prePrReviews.finishFix({
      runId: run.id,
      headSha: fix.headSha,
      createdAt: fix.createdAt,
      state: "finished",
      outcome: "not_fixed",
      reason: "interrupted",
      fixedHeadSha: null,
      findings: decisionsOf(count, undefined, "interrupted"),
      costUsd: 0,
      activeMs: 0,
    });
  }
}

/**
 * PR 前のレビューの指摘を、実装のセッションに渡して、直させる。
 *
 * レビューが指摘を見つけた(`reviewed` で、指摘が1件以上)、検証済みのコミットだけが対象である。そのコミットの直しの記録があれば、何もしない。
 * 実行の残りが、直しの上限と予備の合計に足りなければ、直さず、直せなかったことを記録する(`prePrFixSkipReason`)。
 * 直すときは、エージェントを起こす前に、途中の行を書く。その後、主のセッションを続けて、指摘を渡し(`fixFindingsPrompt`)、指摘ごとの答えを書かせる(`findingAnswersPrompt`)。
 * 直す段の全体に、金額と時間の上限(`PRE_PR_FIX_LIMITS`)を掛ける。
 *
 * 直した後のコミットは、検証を全部もう一度流す。通らなければ、同じセッションに1回だけ直させる(`verifyWithFixes`)。
 * 通らなければ、検証したコミットに戻す。通っても、直しのコミットが CI のファイルを変えたか、秘密の値を持つか、走査できなければ、戻す。
 * コミットを足さずに、直したと答えたとき、ブランチを動かしたとき(履歴の書き換え、別のブランチ)、答えが決まった形でなかったときも、戻す。
 * 戻したときは、直したと答えた指摘を、直せなかったことにする。見送った指摘と、質問への答えは、答えのまま残す。
 *
 * エージェントの起動が、実行の上限か、直しの上限で終わらなかったとき、エージェントが失敗したときも、実行は失敗にせず、戻して進む。
 * 一時停止と中止、利用の上限は、止めずに通す。途中の行は残り、次の入口が、片づける(`settleInterruptedFix`)。
 * 直した後は、もう一度レビューしない。
 *
 * @param context 検証を通った実行。
 * @param verified 検証の結果。このコミットを、レビューした。
 * @returns 直したコミットを検証して残したなら、その検証の結果。残さなかったとき(直さなかった、戻した)は undefined。
 */
export async function fixPrePrFindings(
  context: RunContext,
  verified: Verified,
): Promise<Verified | undefined> {
  const { deps, run } = context;
  const head = verified.head;
  await settleInterruptedFix(context);
  const review = deps.prePrReviews
    .listByRun(run.id)
    .find((one) => one.headSha === head);
  if (review?.outcome !== "reviewed") return undefined;
  const { findings } = review.report;
  if (findings.length === 0) return undefined;
  if (
    deps.prePrReviews.listFixesByRun(run.id).some((fix) => fix.headSha === head)
  ) {
    return undefined;
  }
  const startedAt = deps.clock.now();
  const before = spentOf(context);
  const finish = (result: {
    readonly drafts: readonly PrePrFindingDraft[] | undefined;
    readonly stopped: PrePrFixStopReason | null;
    readonly kept: Verified | undefined;
  }) => {
    const after = spentOf(context);
    const spent = {
      costUsd: Math.max(0, after.costUsd - before.costUsd),
      activeMs: Math.max(0, after.activeMs - before.activeMs),
    };
    const base = {
      runId: run.id,
      headSha: head,
      createdAt: startedAt,
      state: "finished" as const,
      findings: decisionsOf(findings.length, result.drafts, result.stopped),
      ...spent,
    };
    deps.prePrReviews.finishFix(
      result.kept === undefined
        ? {
            ...base,
            outcome: "not_fixed",
            reason: result.stopped,
            fixedHeadSha: null,
          }
        : {
            ...base,
            outcome: "fixed",
            reason: null,
            fixedHeadSha: result.kept.head,
          },
    );
    if (result.stopped !== null) {
      deps.log(
        `The fix of the pre-PR review findings of run ${run.id} kept no commit: reason=${result.stopped}`,
      );
    }
  };
  const skipped = prePrFixSkipReason({
    budgetLeftUsd: leftOf(() => context.usage.budgetLeft()),
    timeLeftMs: leftOf(() => context.usage.timeLeft()),
  });
  if (skipped !== undefined) {
    finish({ drafts: undefined, stopped: skipped, kept: undefined });
    return undefined;
  }
  // 検証したコミットのままでなければ、ここでは直さない。PR を作る前の確かめ(`ensureVerifiedBranch`)が、失敗にする。
  if (!(await isAt(context, head))) return undefined;
  deps.prePrReviews.startFix({
    runId: run.id,
    headSha: head,
    createdAt: startedAt,
  });
  const state: { drafts: readonly PrePrFindingDraft[] | undefined } = {
    drafts: undefined,
  };
  let result: { kept: Verified } | { stopped: PrePrFixStopReason | null };
  try {
    result = await attempt(context, verified, findings, state);
  } catch (error) {
    const reason = stopReasonOf(error);
    if (reason === undefined) throw error;
    deps.logError(
      `The fix of the pre-PR review findings of run ${run.id} did not finish:`,
      reason,
    );
    result = { stopped: reason };
  }
  const kept = "kept" in result ? result.kept : undefined;
  if (kept === undefined && !(await isAt(context, head))) {
    await putBack(context, head);
  }
  finish({
    drafts: state.drafts,
    stopped: "stopped" in result ? result.stopped : null,
    kept,
  });
  return kept;
}
