import { RunStopped } from "@/server/application/run-control";
import {
  type ClaimFacts,
  type ClaimFile,
  claimJudgePrompt,
  type ClaimReview,
} from "@/server/application/run-work-item-claim-prompts";
import {
  limitStopOf,
  roleUsageOf,
  type RunContext,
  RunFailure,
  runLeftOf,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import type { Verified } from "@/server/application/run-work-item-verify";
import { scanPullRequestText } from "@/server/application/scan-before-push";
import {
  createCommandLog,
  type LoggedCommand,
} from "@/server/domain/agent-commands";
import { verifiedCommands } from "@/server/domain/body-commands";
import { unbackedParts } from "@/server/domain/command-backing";
import { documentApproved } from "@/server/domain/gate-document";
import { withoutImageReferences } from "@/server/domain/image-references";
import {
  replaceLocalFolders,
  revealsLocalName,
} from "@/server/domain/local-names";
import {
  type Claim,
  CLAIM_CHECK_LIMITS,
  type ClaimCheck,
  type ClaimCheckFailureReason,
  type JudgeClaim,
  judgedClaims,
  mergedClaims,
  NOTHING_TO_CHECK,
} from "@/server/domain/pr-claim-check";
import { PRE_PR_FIX_LIMITS } from "@/server/domain/pre-pr-review-fix";
import { workTreeOwnerId } from "@/server/domain/run";
import {
  launchPurposeOfRole,
  type SecondarySessionRole,
} from "@/server/domain/run-session";
import { grantedCap } from "@/server/domain/stage-cap";

// 本文の主張の判定のセッションの役割。
const ROLE: SecondarySessionRole = "claim_check";

// 本文の確認に使う読み書きを、失敗しても投げずに、ログに残して続ける。
// 本文の確認は記録するだけなので、保存や読み出しの失敗で、PR を作る流れを止めない。
function guarded<T>(
  context: RunContext,
  what: string,
  action: () => T,
): T | undefined {
  try {
    return action();
  } catch (error) {
    context.deps.logError(`Failed to ${what} of run ${context.run.id}:`, error);
    return undefined;
  }
}

/**
 * 本文の確認の結果を、実行に保存する。同じ実行の結果は、置き換える。
 *
 * 保存できなくても、投げずに、ログに残す。
 *
 * @param context 実行。
 * @param check 保存する結果。
 */
export function saveClaimCheck(context: RunContext, check: ClaimCheck): void {
  guarded(context, "save the claim check", () => {
    context.deps.claimChecks.save(
      context.run.id,
      check,
      context.deps.clock.now(),
    );
  });
}

/** 本文の確認が挙げる主張の数の上限。 */
const CLAIMS_MAX = 50;

// 作業ログの読み出しの結果。読めた(`read`)、不完全(`incomplete`)、想定しない失敗(`error`)。
type LogRead =
  | { readonly kind: "read"; readonly commands: readonly LoggedCommand[] }
  | { readonly kind: "incomplete" }
  | { readonly kind: "error" };

// 同じ作業のフォルダを使う実行の ID。古い順で、この実行が最後。
function worktreeRunIds(context: RunContext): readonly string[] {
  const { deps, run } = context;
  const owner = workTreeOwnerId(run);
  const earlier = deps.runs
    .listByWorkItem(run.workItemId)
    .filter((other) => other.id !== run.id && workTreeOwnerId(other) === owner)
    .map((other) => other.id)
    .toReversed();
  return [...earlier, run.id];
}

/**
 * 同じ作業のフォルダの実行すべての作業ログから、エージェントが動かしたコマンドを読む。
 *
 * 作業ログは、実行ごとの別のファイルである。修正の実行と続きの実行は、前の実行が動かしたコマンドも裏づけにするため、全部読む。
 * 次のどれかがあれば、ログは不完全とみなし、何も返さない。
 * - 大きいので、先頭を読まなかったログ
 * - エージェントを起動した記録があるのに、空のログ
 * - 動かしたコマンドの文字数の合計が、上限を超えるログ(`createCommandLog`)
 * 作業ログは、実行ごとに1つずつ読み、読むたびにコマンドを集める。ほかの処理に時間を渡しながら進め、全体の仕事を上限で抑える。
 *
 * @param context 実行。
 * @returns コマンド。最後に動かした順で、新しいものが後ろ。ログが不完全なら undefined。
 */
async function readAgentCommands(
  context: RunContext,
): Promise<readonly LoggedCommand[] | undefined> {
  const { deps, run } = context;
  const launched = deps.launchRecords.listByWorkItem(run.workItemId);
  const log = createCommandLog();
  for (const runId of worktreeRunIds(context)) {
    const source = await deps.workLog.read(runId);
    const lost =
      source.lines.length === 0 && (launched.get(runId)?.length ?? 0) > 0;
    if (source.headCut || lost) return undefined;
    if (!log.add(source.lines, runId === run.id)) return undefined;
  }
  return log.commands();
}

// 作業ログを読む。想定しない失敗は、ログに残して `error` にする。止める合図は、そのまま通す。
async function readLog(context: RunContext): Promise<LogRead> {
  try {
    const commands = await readAgentCommands(context);
    // ログを読む間に、一時停止か中止を頼まれていれば、ここで受ける。
    context.stop.check();
    return commands === undefined
      ? { kind: "incomplete" }
      : { kind: "read", commands };
  } catch (error) {
    if (error instanceof RunStopped) throw error;
    context.deps.logError(
      `Failed to read the work log of run ${context.run.id} to check the pull request body:`,
      error,
    );
    return { kind: "error" };
  }
}

// 確かめの1つの結果。行って、主張を挙げた(`claims`)か、行わなかった(`reason`)か。
type Part =
  | { readonly claims: readonly Claim[] }
  | { readonly reason: ClaimCheckFailureReason };

/**
 * 本文に書いたコマンドを、記録と照らす(規則)。
 *
 * 見つけたコマンドがなければ、何も読まず、主張を挙げない。
 * 照らす記録は、検証の名前とコマンド、準備のコマンド、同じ作業のフォルダの実行すべての作業ログのコマンドである。
 * 本文のコマンドは、つないだ文(`&&` `;` など)のうち、記録に裏づけられない文だけを、主張にする(`unbackedParts`)。主張は50件までである。
 * ログが不完全なときは、何も挙げず、不完全だったことを結果にする。想定しない失敗は、ログに残す。
 */
function checkCommands(
  context: RunContext,
  input: {
    readonly commands: readonly string[];
    readonly verified: Verified;
  },
  log: LogRead,
): Part {
  if (input.commands.length === 0) return { claims: [] };
  if (log.kind === "incomplete") return { reason: "log_incomplete" };
  if (log.kind === "error") return { reason: "error" };
  try {
    const unbacked = unbackedParts([
      ...input.verified.config.checks.flatMap((check) => [
        check.name,
        check.run,
      ]),
      ...(context.config?.services ?? []),
      ...(context.config?.setup ?? []),
      ...log.commands.map((one) => one.command),
    ]);
    const quotes = [...new Set(input.commands.flatMap(unbacked))];
    return {
      claims: quotes.slice(0, CLAIMS_MAX).map((quote) => ({
        quote,
        verdict: "unsupported" as const,
        source: "rule" as const,
      })),
    };
  } catch (error) {
    context.deps.logError(
      `Failed to check the commands in the pull request body of run ${context.run.id}:`,
      error,
    );
    return { reason: "error" };
  }
}

// 人が承認した受け入れ条件。要件の流れを持たない実行と、承認のない要件は、空。
function approvedCriteria(context: RunContext): readonly string[] {
  const requirements = context.deps.runRequirements.findLatestOfFlow(
    workTreeOwnerId(context.run),
  );
  return requirements !== undefined && documentApproved(requirements)
    ? requirements.acceptanceCriteria
    : [];
}

// PR 前のレビューの結果。同じ作業のフォルダの実行の、レビューした記録のうち、いちばん新しいもの。なければ undefined。
function latestReview(
  context: RunContext,
  head: string,
): ClaimReview | undefined {
  const reviewed = worktreeRunIds(context)
    .flatMap((runId) => context.deps.prePrReviews.listByRun(runId))
    .flatMap((review) =>
      review.outcome === "reviewed" ? [{ review, report: review.report }] : [],
    )
    .toSorted(
      (a, b) => a.review.createdAt.getTime() - b.review.createdAt.getTime(),
    )
    .at(-1);
  return reviewed === undefined
    ? undefined
    : {
        summary: reviewed.report.summary,
        mustTitles: reviewed.report.findings
          .filter((finding) => finding.label === "must")
          .map((finding) => finding.title),
        otherCommit: reviewed.review.headSha !== head,
      };
}

// 判定に渡す、動かしたコマンド。新しい順にして、この Mac の場所の名前を書き換える。読めなければ undefined。
function commandFacts(
  context: RunContext,
  log: LogRead,
): readonly LoggedCommand[] | undefined {
  if (log.kind !== "read") return undefined;
  return log.commands.toReversed().map((one) => ({
    ...one,
    command: replaceLocalFolders(one.command, context.deps.local),
  }));
}

// 判定が書いた理由のうち、この Mac の場所の名前を含むものを捨てる。主張は、理由がなければ書けないので、主張ごと捨てる。
function withoutLocalNames(
  context: RunContext,
  claims: readonly JudgeClaim[],
): readonly JudgeClaim[] {
  return claims.filter(
    (claim) => !revealsLocalName(claim.reason, context.deps.local),
  );
}

// 判定の理由を、秘密の値の走査にかける。見つかったか、走査できなければ、false。
async function reasonsAreClean(
  context: RunContext,
  claims: readonly JudgeClaim[],
): Promise<boolean> {
  if (claims.length === 0) return true;
  const verdict = await scanPullRequestText(context.deps.leaks, context.stop, {
    title: "",
    // 記録に書く時に画像への参照を除くので、除いた後の文も見る。前後がつながって、秘密の値になりうるため。
    body: claims
      .flatMap(({ reason }) => [
        ...new Set([reason, withoutImageReferences(reason)]),
      ])
      .join("\n"),
  });
  return verdict.kind === "clean";
}

// 判定を失敗にした例外の理由。予期した止まりは、ログに理由だけを残し、エージェントの文は残さない。
// 想定しない例外は、そのままログの口に渡す。文字列にすると、内部エラーに数えられず、保存先の例外の文もログに出る。
function judgeFailureOf(error: unknown): {
  readonly reason: ClaimCheckFailureReason;
  readonly log: unknown;
} {
  const limit = limitStopOf(error);
  if (limit !== undefined) return { reason: limit, log: `reason=${limit}` };
  if (error instanceof UsageLimitReached) {
    return { reason: "usage_limited", log: "reason=usage_limited" };
  }
  if (error instanceof RunFailure) {
    return {
      reason: "agent_error",
      log: `reason=agent_error kind=${error.kind}`,
    };
  }
  return { reason: "agent_error", log: error };
}

/**
 * 本文の主張を、新しいセッションで、記録と照らさせる(判定)。
 *
 * 道具も MCP サーバーも持たない、新しいセッションを1回だけ起動する。役割の合計に、金額と時間の上限を掛ける(`RunContext.stageLimits` の `claimCheck`)。頼み直さない。
 * 答えの引用が本文にないものは、捨てる。判定の理由は、この Mac の場所の名前を含むものを捨て、残りを、秘密の値の走査にかける。
 * 走査で見つかったか、走査できなければ、判定の結果をすべて捨てる(`leak`)。
 * 止める合図(`RunStopped`)と、拡張の食い違い(`extension_mismatch`)のほかは、何があっても投げない。
 * 上限、利用の上限、起動の失敗、読めない答え、想定しない失敗は、判定をしなかった理由にする。
 *
 * @param context 実行。
 * @param input `body` は本文。`verified` は検証の結果。`files` は変えたファイルで、差分を渡さないときは undefined。
 * @param log 作業ログの読み出しの結果。
 * @returns 挙げた主張か、判定をしなかった理由。
 */
async function judgeClaims(
  context: RunContext,
  input: {
    readonly body: string;
    readonly verified: Verified;
    readonly files: readonly ClaimFile[] | undefined;
  },
  log: LogRead,
): Promise<Part> {
  const { deps } = context;
  try {
    const facts: ClaimFacts = {
      body: input.body,
      checks: input.verified.config.checks,
      fixCount: input.verified.fixCount,
      files: input.files,
      criteria: approvedCriteria(context),
      review: latestReview(context, input.verified.head),
      commands: commandFacts(context, log),
    };
    // 上限は、役割の合計に掛かる。実行を再開しても、増やさない。
    const session = context.secondarySession(ROLE, {
      cap: grantedCap(context.stageLimits.claimCheck, {
        spent: roleUsageOf(context, ROLE),
        left: runLeftOf(context),
        reserve: PRE_PR_FIX_LIMITS,
        assured: CLAIM_CHECK_LIMITS,
      }),
      fresh: true,
    });
    const answered = await session.answer(
      claimJudgePrompt(facts, () => deps.ids.generate()),
      deps.claimJudge.jsonSchema,
      launchPurposeOfRole(ROLE),
    );
    const parsed = deps.claimJudge.parse(answered.structuredOutput);
    if (parsed === undefined) return { reason: "no_answer" };
    const claims = withoutLocalNames(context, judgedClaims(parsed, input.body));
    return (await reasonsAreClean(context, claims))
      ? { claims }
      : { reason: "leak" };
  } catch (error) {
    if (error instanceof RunStopped) throw error;
    // 拡張のファイルが書き換わった起動は、ほかの場所と同じく、飲み込まず、実行を失敗にする。
    if (error instanceof RunFailure && error.kind === "extension_mismatch") {
      throw error;
    }
    const failure = judgeFailureOf(error);
    deps.logError(
      `The check of the claims in the pull request body of run ${context.run.id} did not finish:`,
      failure.log,
    );
    return { reason: failure.reason };
  }
}

// 2つの確かめの結果を、1つにする。
function combined(examined: number, rule: Part, judge: Part): ClaimCheck {
  if ("claims" in rule) {
    return "claims" in judge
      ? {
          outcome: "complete",
          examined,
          claims: mergedClaims(rule.claims, judge.claims).slice(0, CLAIMS_MAX),
        }
      : {
          outcome: "commands_only",
          examined,
          claims: rule.claims,
          reason: judge.reason,
        };
  }
  return "claims" in judge
    ? {
        outcome: "judge_only",
        examined,
        claims: judge.claims,
        reason: rule.reason,
      }
    : { outcome: "failed", examined, reason: judge.reason };
}

/**
 * PR の本文に書いた主張を、ファクトリーの記録と照らす。
 *
 * 結果は保存しない。PR に書いたと分かった後に、`saveClaimCheck` で保存する。
 * 記録するだけで、PR の作り方も、本文も、変えない。止める合図(`RunStopped`)と、拡張の食い違い(`extension_mismatch`)のほかは、何があっても投げない。
 * 確かめは2つある。本文のコマンドを、記録と照らす規則と、本文の主張を、新しいセッションが記録と照らす判定である。
 * 片方が行えなくても、もう片方の結果は残し、行わなかった理由を結果に持たせる(`ClaimCheck`)。
 * 本文が空のときは、何も確かめない(`NOTHING_TO_CHECK`)。
 * 本文が代わりの文のときは、どちらも確かめず、理由(`stand_in`)を結果にする。
 *
 * @param context 実行。
 * @param input `body` は、確かめる本文(エージェントが書いた部分)。`standIn` は、本文がファクトリーの代わりの文なら true。`verified` は、検証の結果。`files` は、変えたファイル(足した行と消した行の数つき)で、差分を読めなかったときは undefined。
 * @returns 結果。
 */
export async function checkBodyClaims(
  context: RunContext,
  input: {
    readonly body: string;
    readonly standIn: boolean;
    readonly verified: Verified;
    readonly files: readonly ClaimFile[] | undefined;
  },
): Promise<ClaimCheck> {
  if (input.body.trim() === "") return NOTHING_TO_CHECK;
  const commands = verifiedCommands(input.body);
  const examined = commands.length;
  if (input.standIn) {
    return { outcome: "failed", examined, reason: "stand_in" };
  }
  const log = await readLog(context);
  const rule = checkCommands(
    context,
    { commands, verified: input.verified },
    log,
  );
  const judge = await judgeClaims(context, input, log);
  return combined(examined, rule, judge);
}

/**
 * この実行が保存した、本文の確認の結果を読む。
 *
 * 再開した実行が、見つけた PR を使うときに、前の流れが書いた記録を、確かめ直さずに作るために使う。
 * 読めなければ、なかったことにして、ログに残す。
 *
 * @param context 実行。
 * @returns 結果。なければ undefined。
 */
export function savedClaimCheck(context: RunContext): ClaimCheck | undefined {
  return guarded(context, "read the claim check", () =>
    context.deps.claimChecks.find(context.run.id),
  );
}

/**
 * この実行が保存した、本文の確認の結果を消す。
 *
 * 確かめた本文を、PR に書かなかったときに使う。結果が、PR の本文の結果として、次の修正の実行に引き継がれないようにするため。
 *
 * @param context 実行。
 */
export function forgetClaimCheck(context: RunContext): void {
  guarded(context, "remove the claim check", () => {
    context.deps.claimChecks.remove(context.run.id);
  });
}

/**
 * 同じ PR の、前の実行が保存した、本文の確認の結果を返す。
 *
 * 同じ PR の実行は、PR を作った実行と、その修正の実行である。この実行は含めない。
 * そのうち、結果を持つ、いちばん新しい実行の値を選ぶ。
 * 本文を置き換えない修正の実行が、記録に書く結果として、引き継ぐために使う。
 * 読めなければ、なかったことにして、ログに残す。
 *
 * @param context 修正の実行。
 * @param originRunId PR を作った実行の ID。
 * @returns 前の結果。なければ undefined。
 */
export function carriedClaimCheck(
  context: RunContext,
  originRunId: string,
): ClaimCheck | undefined {
  const { deps, run } = context;
  return guarded(context, "read the claim check of the earlier runs", () => {
    for (const earlier of deps.runs.listByWorkItem(run.workItemId)) {
      if (
        earlier.id === run.id ||
        !(earlier.id === originRunId || earlier.originRunId === originRunId)
      ) {
        continue;
      }
      const found = deps.claimChecks.find(earlier.id);
      if (found !== undefined) return found;
    }
    return undefined;
  });
}
