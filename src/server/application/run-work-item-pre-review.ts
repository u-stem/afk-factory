import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import {
  type RunContext,
  RunFailure,
  SessionCapReached,
} from "@/server/application/run-work-item-context";
import {
  preReviewPrompt,
  preReviewReportPrompt,
} from "@/server/application/run-work-item-pre-review-prompts";
import {
  PRE_PR_REVIEW_LIMITS,
  type PrePrReview,
  type PrePrReviewFailureReason,
  type PrePrReviewSkipReason,
  prePrReviewSkipReason,
} from "@/server/domain/pre-pr-review";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import type { SecondarySessionRole } from "@/server/domain/run-session";
import { flowOf } from "@/server/domain/work-item";

// PR 前のレビューのセッションの役割。
const ROLE: SecondarySessionRole = "pre_review";

// 記録する結果。見送りと失敗は理由を、レビューした結果は報告を持つ。
type Outcome =
  | { readonly outcome: "reviewed"; readonly report: ReviewReport }
  | { readonly outcome: "failed"; readonly reason: PrePrReviewFailureReason }
  | { readonly outcome: "skipped"; readonly reason: PrePrReviewSkipReason };

// 結果によらない欄に、結果を足して、記録にする。
function recordOf(
  base: Pick<
    PrePrReview,
    "runId" | "headSha" | "costUsd" | "activeMs" | "createdAt"
  >,
  result: Outcome,
): PrePrReview {
  switch (result.outcome) {
    case "reviewed":
      return {
        ...base,
        outcome: "reviewed",
        reason: null,
        report: result.report,
      };
    case "failed":
      return {
        ...base,
        outcome: "failed",
        reason: result.reason,
        report: null,
      };
    case "skipped":
      return {
        ...base,
        outcome: "skipped",
        reason: result.reason,
        report: null,
      };
  }
}

// 差分のパッチを置く、実行のフォルダの中のファイル。作業のフォルダの外なので、検証したブランチの作業ツリーを汚さない。
const PATCH_FILE = "pre-pr-review.patch";

/**
 * PR を作る前に、実装の実行が、検証した変更を、新しいセッションでレビューし、結果を記録する。
 *
 * 記録するだけである。PR の文も、実行の結果も、ブランチも、変えない。レビューが失敗しても、見送っても、PR を作る流れは、そのまま進む。
 * 働くのは、設定の「PR を出す前のレビュー」(`prePrReview`)が入っていて、PR を作る実装の流れのときだけである。
 * 検証した先頭のコミットごとに1回である。同じ実行の同じコミットの記録があれば、何もしない。一時停止の後に再開した実行が、同じコミットを、もう一度レビューしないため。
 * 実行がコミットを直した後は、新しいコミットを、新しい記録としてレビューする。前の記録は残す。
 *
 * 次の場合は、レビューせず、理由を付けて見送りを記録する(`prePrReviewSkipReason`)。
 * - 差分が空
 * - 実行の金額か時間の残りが、レビューの上限と、PR の題と本文を書かせる分の予備(`PRE_PR_REVIEW_LIMITS`)の合計に足りない
 *
 * レビューは、読む道具だけの、新しいセッションで行う。作業項目のタイトルと説明と、変更のパッチのファイルだけを渡す。
 * 主のセッションの文脈も、実装したエージェントの文も、渡さない。主のセッションの ID と最後の文は、変えない。
 * 新しいセッションは、同じ役割の前のセッションを続けない(`fresh`)。前の先頭のコミットの文脈を、持ち越さないため。
 * 決まった形の報告は、形に沿わなければ1回だけ頼み直す。それでも得られなければ、失敗(`no_report`)を記録する。平文は、残さない。
 * エージェントの起動が、実行の上限か、レビューの上限で終わらなかったときは、失敗を記録して進める。
 * 一時停止と中止、利用の上限は、止めずに通す。記録が書かれる前に通れば、次の入口が、レビューをやり直す。
 *
 * 記録する費用と時間は、このレビューだけの分である。役割の合計の、レビューの前後の差を取る。
 * 実行の合計には、起動のたびに数えて書いてある。
 *
 * @param context 検証を通った実行。
 * @param head 検証した、push するコミット。
 * @param diff PR ぜんたいの差分。読めなければ undefined。空なら、見送る。
 */
export async function reviewBeforePullRequest(
  context: RunContext,
  head: string,
  diff: readonly TreeDiffEntry[] | undefined,
): Promise<void> {
  const { deps, run, item } = context;
  if (
    flowOf(item.kind) !== "implementation" ||
    !deps.settings.get().prePrReview
  ) {
    return;
  }
  if (deps.prePrReviews.listByRun(run.id).some((one) => one.headSha === head)) {
    return;
  }
  const record = (
    result: Outcome,
    spent: { readonly costUsd: number; readonly activeMs: number },
  ) =>
    deps.prePrReviews.record(
      recordOf(
        {
          runId: run.id,
          headSha: head,
          ...spent,
          createdAt: deps.clock.now(),
        },
        result,
      ),
    );
  const skipped = prePrReviewSkipReason({
    empty: diff?.length === 0,
    budgetLeftUsd: leftOf(() => context.usage.budgetLeft()),
    timeLeftMs: leftOf(() => context.usage.timeLeft()),
  });
  if (skipped !== undefined) {
    record(
      { outcome: "skipped", reason: skipped },
      { costUsd: 0, activeMs: 0 },
    );
    return;
  }
  const before = roleUsage(context);
  // 記録する費用と時間は、このレビューだけの分。役割の合計の、レビューの前後の差である。
  const finish = (result: Outcome) => {
    const after = roleUsage(context);
    record(result, {
      costUsd: after.costUsd - before.costUsd,
      activeMs: after.activeMs - before.activeMs,
    });
  };
  try {
    finish(await review(context, head, before));
  } catch (error) {
    const failed = failureOf(error);
    if (failed === undefined) throw error;
    // エージェントの文は、ログに残さない。理由の語だけを残す。
    deps.logError(`The pre-PR review of run ${run.id} did not finish:`, failed);
    finish({ outcome: "failed", reason: failed });
  }
}

// 起動の例外のうち、記録して進めるもの。実行の上限か、レビューの上限か、エージェントの誤り。
// 一時停止、中止、利用の上限などは、undefined を返し、呼ぶ側が、そのまま通す。
function failureOf(error: unknown): PrePrReviewFailureReason | undefined {
  if (error instanceof SessionCapReached) {
    return error.limit === "budget" ? "budget_cap" : "time_cap";
  }
  if (error instanceof RunFailure) {
    return error.kind === "budget_exceeded" || error.kind === "time_exceeded"
      ? "run_limit"
      : "agent_error";
  }
  return undefined;
}

// 実行の金額と時間の残り。使い切っていれば、数えるものが投げる失敗を、0 に読み替える。残りがないことの判断は、見送りに使う。
function leftOf(read: () => number): number {
  try {
    return read();
  } catch (error) {
    if (error instanceof RunFailure) return 0;
    throw error;
  }
}

// この役割が、いままでに使った金額と時間の合計。まだ使っていなければ 0。
function roleUsage(context: RunContext): {
  readonly costUsd: number;
  readonly activeMs: number;
} {
  const session = context.deps.runSessions
    .list(context.run.id)
    .find((one) => one.role === ROLE);
  return { costUsd: session?.costUsd ?? 0, activeMs: session?.activeMs ?? 0 };
}

// 差分のパッチを書き、新しいセッションで読ませて、報告を書かせる。
// パッチを書けなければ、`diff_unreadable`。形に沿った報告を、2回頼んでも得られなければ、`no_report`。
async function review(
  context: RunContext,
  head: string,
  before: { readonly costUsd: number; readonly activeMs: number },
): Promise<Extract<Outcome, { outcome: "reviewed" | "failed" }>> {
  const { deps, run, item } = context;
  const patchPath = `${deps.dirs.runs}/${run.id}/${PATCH_FILE}`;
  try {
    await deps.git.writePatch(context.worktree, context.base, patchPath);
  } catch (error) {
    // 止めた後の失敗は、誤りではない。止めることは、呼ぶ側が通す。
    context.stop.check();
    deps.logError(
      `Failed to write the patch for the pre-PR review of run ${run.id}:`,
      error,
    );
    return { outcome: "failed", reason: "diff_unreadable" };
  }
  context.stop.check();
  // 上限は、このレビューの分として、いままでの合計の上に足す。役割の合計に掛かるため、前のレビューが使った分を除く。
  const session = context.secondarySession(ROLE, {
    cap: {
      budgetUsd: before.costUsd + PRE_PR_REVIEW_LIMITS.capUsd,
      timeMs: before.activeMs + PRE_PR_REVIEW_LIMITS.capMs,
    },
    fresh: true,
  });
  await session.read(
    preReviewPrompt({ item, patchPath, headSha: head }, () =>
      deps.ids.generate(),
    ),
  );
  // 方式は、読むだけ。コードは動かしていない。
  const facts = {
    headSha: head,
    mode: "read_only",
    executed: false,
    stopReason: null,
  } as const;
  for (const retry of [false, true]) {
    const answered = await session.answer(
      preReviewReportPrompt(retry),
      deps.reviewReport.jsonSchema,
    );
    const report = deps.reviewReport.parse(answered.structuredOutput, facts);
    if (report !== undefined) return { outcome: "reviewed", report };
  }
  return { outcome: "failed", reason: "no_report" };
}
