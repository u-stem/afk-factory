import { readCiLinks } from "@/server/application/held-ci-files";
import { askInForm } from "@/server/application/run-work-item-answer";
import {
  type AgentSession,
  limitStopOf,
  type RunContext,
  RunFailure,
  runLeftOf,
} from "@/server/application/run-work-item-context";
import {
  findingAnswersPrompt,
  fixFindingsPrompt,
} from "@/server/application/run-work-item-fix-findings-prompts";
import { lookAtUnseenScreens } from "@/server/application/run-work-item-screen-look";
import {
  type Verified,
  verifyWithFixes,
} from "@/server/application/run-work-item-verify";
import {
  branchAfterWork,
  isAt,
  putBack,
} from "@/server/application/run-work-item-worktree";
import { scanCommits } from "@/server/application/scan-before-push";
import { isCiFile } from "@/server/domain/ci-files";
import {
  decisionsOf,
  type PrePrFindingDraft,
  prePrFixCap,
  prePrFixSkipReason,
  type PrePrFixStopReason,
} from "@/server/domain/pre-pr-review-fix";
import type { ReviewFinding } from "@/server/domain/pull-request-review";
import { minus, type Spend } from "@/server/domain/review-readers";
import type { FailureKind } from "@/server/domain/run";
import { screenLookInFixReserve } from "@/server/domain/screen-look";
import {
  type GrantedCap,
  LIMIT_KINDS,
  limitStopReason,
  ownerOf,
} from "@/server/domain/stage-cap";
import { FIXING_FINDINGS_LAUNCH } from "@/server/domain/work-log";

// 指摘ごとの答えを頼む回数。1回目が決まった形でなければ、もう1回だけ頼む。
const MAX_ASKS = 2;

// 直した後の検証で、直させてよい数える直しの回数。1回だけである(#216 の、終わらない見直しを避けるため)。
const VERIFY_FIXES = 1;

// この実行の直しが、いままでに使った金額と時間の合計。中断の前の分も含む。
function fixSpentOf(context: RunContext): Spend {
  const row = context.deps.runs.findById(context.run.id) ?? context.run;
  return row.fixStageSpent ?? { costUsd: 0, activeMs: 0 };
}

// 直しの記録1件の費用。実行の直しの合計から、終えた記録が持つ分を引く。中断して消した記録の分は、次の記録に入る。
function unrecordedSpend(context: RunContext): Spend {
  const spent = context.deps.prePrReviews
    .listFixesByRun(context.run.id)
    .reduce<Spend>(
      (left, fix) => (fix.state === "finished" ? minus(left, fix) : left),
      fixSpentOf(context),
    );
  return {
    costUsd: Math.max(0, spent.costUsd),
    activeMs: Math.max(0, spent.activeMs),
  };
}

// 失敗の種類から、直しの理由を決める。
// 上限で止まった失敗は、先に分けてある(`limitStopOf`)。エージェントの起動の失敗(VM の失敗も)はエージェントの失敗、ほかは、直した後の検証が通らなかった(検証の種類)ものとする。
function reasonOfKind(kind: FailureKind): PrePrFixStopReason {
  switch (kind) {
    case "agent_error":
    case "extension_mismatch":
    case "sandbox_failed":
      return "agent_error";
    default:
      return "verification_failed";
  }
}

// 起動の例外のうち、コミットを残さずに進めるもの。実行の上限か、直しの上限か、エージェントの誤り。
// 一時停止、中止、利用の上限などは、undefined を返し、呼ぶ側が、そのまま通す。
function stopReasonOf(error: unknown): PrePrFixStopReason | undefined {
  const limit = limitStopOf(error);
  if (limit !== undefined) return limit;
  if (error instanceof RunFailure) return reasonOfKind(error.kind);
  return undefined;
}

// 戻すのに失敗したときの、失敗の詳細に書く句。
const AFTER_FIX = "the fix of the review findings";

// 検証のコマンドの時間も、直しの合計に足す。
function countingFix(context: RunContext): RunContext {
  const { usage } = context;
  return {
    ...context,
    usage: {
      ...usage,
      runCommand: (command, options) =>
        usage.runCommand(command, { ...options, forFix: true }),
    },
  };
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
    checked = await verifyWithFixes(countingFix(context), {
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
  const asksUnconfirmed = findings.some(
    (finding) => finding.depth === "traced" || finding.depth === "guessed",
  );
  for (let ask = 0; ask < MAX_ASKS; ask += 1) {
    const answered = await askInForm(session, {
      prompt: async (form) =>
        findingAnswersPrompt(findings.length, ask > 0, form, asksUnconfirmed),
      jsonSchema: deps.findingAnswers.jsonSchema,
      purpose: "text",
      label: FIXING_FINDINGS_LAUNCH,
    });
    const drafts = deps.findingAnswers.parse(answered.value, findings);
    if (drafts !== undefined) return drafts;
  }
  return undefined;
}

// 直しの試み。直す起動、答えを書かせる起動、ブランチの確かめ、見ていない画面の確かめ、直した後の検証の順に進める。
// 答えは、得られた時点で `state` に書く。後の段で上限に達しても、答えは残るため。
async function attempt(
  context: RunContext,
  verified: Verified,
  findings: readonly ReviewFinding[],
  state: { drafts: readonly PrePrFindingDraft[] | undefined },
  cap: GrantedCap,
): Promise<
  { readonly kept: Verified } | { readonly stopped: PrePrFixStopReason | null }
> {
  const { deps } = context;
  const session = context.cappedSession(cap);
  await session.work(
    fixFindingsPrompt(findings, () => deps.ids.generate()),
    "build",
    FIXING_FINDINGS_LAUNCH,
  );
  state.drafts = await askAnswers(context, session, findings);
  if (state.drafts === undefined) return { stopped: "no_answer" };
  const claimsFix = state.drafts.some((draft) => draft.status === "fixed");
  switch (await branchAfterWork(context, verified.head)) {
    case "moved":
      return { stopped: "branch_moved" };
    case "unchanged":
      return { stopped: claimsFix ? "not_committed" : null };
    case "advanced": {
      const left = runLeftOf(context);
      const rest = prePrFixCap(
        context.stageLimits.prePrFix,
        fixSpentOf(context),
        left,
      );
      // 直しが画面のコードを変えたときは、直す前に見た画面が古くなる。検証の前に、見させる。
      const looked = await lookAtUnseenScreens(context, {
        stage: "look_in_fix",
        from: verified.head,
        left,
        reserve: screenLookInFixReserve(rest, verified.checkMs),
        label: FIXING_FINDINGS_LAUNCH,
      });
      // 段の上限は、開いた時点からの、実行の合計の増え分に掛かる。確かめの分を引かないよう、確かめる前の残りで開き直す。
      return checkFix(
        context,
        verified,
        looked ? context.cappedSession(rest) : session,
      );
    }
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
    await putBack(context, fix.headSha, AFTER_FIX);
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
      ...unrecordedSpend(context),
    });
  }
}

// 中断の前の直しが、工程の上限を使い切っていれば、その理由。実行の残りの不足は、始める条件(`prePrFixSkipReason`)が見る。
function usedUp(cap: GrantedCap): PrePrFixStopReason | undefined {
  const spent = LIMIT_KINDS.find(
    (kind) =>
      ownerOf(cap, kind) === "stage" &&
      (kind === "budget" ? cap.budgetUsd : cap.timeMs) <= 0,
  );
  return spent === undefined ? undefined : limitStopReason(spent, "stage");
}

/**
 * PR 前のレビューの指摘を、実装のセッションに渡して、直させる。
 *
 * レビューが指摘を見つけた(`reviewed` で、指摘が1件以上)、検証済みのコミットだけが対象である。そのコミットの直しの記録があれば、何もしない。
 * 実行の残りが、直しを始めるのに要る分と予備の合計に足りなければ、直さず、直せなかったことを記録する(`prePrFixSkipReason`)。
 * 直すときは、エージェントを起こす前に、途中の行を書く。その後、主のセッションを続けて、指摘を渡し(`fixFindingsPrompt`)、指摘ごとの答えを書かせる(`findingAnswersPrompt`)。
 * 直す段の全体に、金額と時間の上限(`RunContext.stageLimits` の `prePrFix`)を掛ける。中断して再開した分も、同じ実行のほかの直しの分も、合わせて数える(`prePrFixCap`)。
 * 使った分が、もう上限に届いていれば、途中の行を書かずに、上限で止まったことを記録する。
 *
 * 直した後のコミットは、検証を全部もう一度流す。通らなければ、同じセッションに1回だけ直させる(`verifyWithFixes`)。
 * 通らなければ、検証したコミットに戻す。通っても、直しのコミットが CI のファイルを変えたか、秘密の値を持つか、走査できなければ、戻す。
 * コミットを足さずに、直したと答えたとき、ブランチを動かしたとき(履歴の書き換え、別のブランチ)、答えが決まった形でなかったときも、戻す。
 * 戻したときは、直したと答えた指摘を、直せなかったことにする。見送った指摘と、質問への答えは、答えのまま残す。
 *
 * エージェントの起動が、実行の上限か、直しの上限で終わらなかったとき、エージェントが失敗したときも、実行は失敗にせず、戻して進む。
 * 一時停止と中止、利用の上限は、止めずに通す。途中の行は残り、次の入口が、片づける(`settleInterruptedFix`)。
 * ただし、見ていない画面の確かめが利用の上限に達したときは、確かめだけをやめて、直したコミットの検証へ進む(`lookAtUnseenScreens`)。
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
  const finish = (result: {
    readonly drafts: readonly PrePrFindingDraft[] | undefined;
    readonly stopped: PrePrFixStopReason | null;
    readonly kept: Verified | undefined;
  }) => {
    const base = {
      runId: run.id,
      headSha: head,
      createdAt: startedAt,
      state: "finished" as const,
      findings: decisionsOf(findings.length, result.drafts, result.stopped),
      ...unrecordedSpend(context),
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
  const limit = context.stageLimits.prePrFix;
  const left = runLeftOf(context);
  const cap = prePrFixCap(limit, fixSpentOf(context), left);
  const skipped = usedUp(cap) ?? prePrFixSkipReason(left, limit);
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
    result = await attempt(context, verified, findings, state, cap);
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
    await putBack(context, head, AFTER_FIX);
  }
  finish({
    drafts: state.drafts,
    stopped: "stopped" in result ? result.stopped : null,
    kept,
  });
  return kept;
}
