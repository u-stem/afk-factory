import type { TreeDiffEntry } from "@/server/application/ports/git-workspace";
import { reviewDesignOf } from "@/server/application/review-design";
import { askInForm } from "@/server/application/run-work-item-answer";
import {
  changesBaseOf,
  leftOf,
  roleUsageOf,
  type RunContext,
  RunFailure,
  SessionCapReached,
} from "@/server/application/run-work-item-context";
import {
  recordReviewNotRun,
  runMutationTest,
} from "@/server/application/run-work-item-mutation";
import { collectNameUses } from "@/server/application/run-work-item-name-uses";
import {
  preReviewPrompt,
  preReviewReportPrompt,
} from "@/server/application/run-work-item-pre-review-prompts";
import {
  collectCombinedChanges,
  patchFilesOf,
  recordChildArrival,
} from "@/server/application/run-work-item-siblings";
import {
  type ApprovedMeasure,
  NO_MEASURE,
  withParentMeasure,
} from "@/server/application/split-parent-records";
import { patternHasStage, patternOfRun } from "@/server/domain/flow-pattern";
import { documentApproved } from "@/server/domain/gate-document";
import type { Survivors } from "@/server/domain/mutation-test";
import type { ReviewDesign } from "@/server/domain/origin-request";
import {
  PRE_PR_REVIEW_LIMITS,
  type PrePrReview,
  type PrePrReviewFailureReason,
  type PrePrReviewForcedReason,
  type PrePrReviewSkipReason,
  prePrReviewSkipReason,
} from "@/server/domain/pre-pr-review";
import { hasFixedHead } from "@/server/domain/pre-pr-review-fix";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import { aspectsOf, type ReviewAspect } from "@/server/domain/review-aspect";
import type { RiskAssessment } from "@/server/domain/risk-tier";
import { type FailureKind, workTreeOwnerId } from "@/server/domain/run";
import {
  launchPurposeOfRole,
  type SecondarySessionRole,
} from "@/server/domain/run-session";
import {
  lastToArrive,
  type SplitSibling,
} from "@/server/domain/work-item-split";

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
    | "runId"
    | "headSha"
    | "costUsd"
    | "activeMs"
    | "outsideReadCount"
    | "forcedReason"
    | "lastChild"
    | "createdAt"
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

// 設定が切れているのに働く理由。設定が入っていれば、理由は設定なので null(危険度が高くても、受け入れ条件があっても、残さない)。
// 設定が切れていて、どちらにも当たらなければ、働かないので null。呼ぶ側が、設定と合わせて決める。
function forcedReasonOf(input: {
  readonly enabled: boolean;
  readonly highRisk: boolean;
  readonly hasCriteria: boolean;
}): PrePrReviewForcedReason | null {
  if (input.enabled) return null;
  if (input.highRisk) return "risk";
  return input.hasCriteria ? "requirements" : null;
}

// レビューの物差しにする、人が承認した要件。要件のパターンの実行だけが持つ。
// 要件のパターンなのに、要件を読み戻せないときは、物差しのないレビューにせず、実装の頼みと同じ失敗にする。
// 承認のない要件(門を持たなかった前の記録)は、渡さない。
function approvedMeasureOf(context: RunContext): ApprovedMeasure {
  const { deps, run, item } = context;
  if (!patternHasStage(patternOfRun(run, item.kind), "requirements")) {
    return NO_MEASURE;
  }
  const requirements = deps.runRequirements.findLatestOfFlow(
    workTreeOwnerId(run),
  );
  if (requirements === undefined) {
    throw new RunFailure(
      "no_requirements",
      "the run has no requirements to review against",
    );
  }
  return documentApproved(requirements) ? requirements : NO_MEASURE;
}

// 設計で分けたサブ項目なら、親の要件の分を足した物差し。
function measureOf(context: RunContext): ApprovedMeasure {
  const { deps, item } = context;
  return withParentMeasure(deps, item.id, approvedMeasureOf(context));
}

// 差分のパッチを置く、実行のフォルダの中のファイル。作業のフォルダの外なので、検証したブランチの作業ツリーを汚さない。
const PATCH_FILE = "pre-pr-review.patch";

/**
 * PR を作る前に、実装の実行が、検証した変更を、新しいセッションでレビューし、結果を記録する。
 *
 * この関数は、読んで記録するだけである。PR の文も、実行の結果も、ブランチも、変えない(例外は、ミューテーションテストのコマンドの後に、作業のフォルダを戻せない失敗)。レビューが失敗しても、見送っても、PR を作る流れは、そのまま進む。
 * 見つかった指摘を直すのは、この後の段である(`fixPrePrFindings`)。
 * 働くのは、PR を作る実装の流れで、設定の「PR 前のレビュー」(`prePrReview`)が入っているか、変更の危険度が高(`high`)か、人が承認した要件の受け入れ条件があるときである。
 * 危険度が高のときと、受け入れ条件があるときは、設定が切れていても働く。そのときの記録は、対象にした理由(`forcedReason`)を持つ。
 * 両方に当たるときの理由は、危険度(`risk`)である。
 * 中と低は、設定にしたがう。危険度を決めなかった実行(`risk` が undefined)も、設定にしたがう。
 * 要件のパターンの実行で、要件を読み戻せなければ、受け入れ条件なしでレビューせずに、実行を失敗(`no_requirements`)にする。実装の頼みと同じ失敗である(`plannedOf`)。
 * 検証した先頭のコミットごとに1回である。同じ実行の同じコミットの記録があれば、何もしない。一時停止の後に再開した実行が、同じコミットを、もう一度レビューしないため。
 * 実行が検証の直しでコミットを直した後は、新しいコミットを、新しい記録としてレビューする。前の記録は残す。
 * 設計で分けたサブ項目は、レビューに着いたことを、先に記録する。最後に着いたサブ項目のレビューには、ほかのサブ項目の変更も渡す(`collectCombinedChanges`)。
 * 指摘を直したコミット(直しの記録が、直した後の先頭として持つもの)は、レビューしない。直した後は、もう一度レビューしない(`fixPrePrFindings`)。
 *
 * 次の場合は、レビューせず、理由を付けて見送りを記録する(`prePrReviewSkipReason`)。
 * - 差分が空
 * - 実行の金額か時間の残りが、レビューの上限と、PR の題と本文を書かせる分の予備(`PRE_PR_REVIEW_LIMITS`)の合計に足りない
 *
 * リポジトリの設定に `mutation` があれば、見送らないと決めた後、レビューの直前に、そのコマンドを1回流す(`runMutationTest`)。
 * 変えた行の、生き残った変異を、レビューの頼みに渡す。流せなくても、レビューは進む。
 * レビューの対象でない実行と、見送った実行は、コマンドを流さず、流さなかった理由だけを、ミューテーションテストの記録に残す(`recordReviewNotRun`)。
 *
 * レビューは、読む道具だけの、新しいセッションで行う。渡すのは、作業項目のタイトルと説明、承認した受け入れ条件、変更のパッチのファイル、通った検証の名前、生き残った変異である。
 * 検証の名前は、実装の実行が、このコミットで通したものとして伝える。この起動はコマンドを動かせないので、動かし直させない。
 * 主のセッションの文脈も、実装したエージェントの文も、渡さない。主のセッションの ID と最後の文は、変えない。
 * 新しいセッションは、同じ役割の前のセッションを続けない(`fresh`)。前の先頭のコミットの文脈を、持ち越さないため。
 * 報告は、読む起動のキャッシュを読めるときは、同じ読む道具のまま、呼び出しを断り、文の中の JSON で書かせる。読めないときは、道具を渡さずに書かせる(`askInForm`)。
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
 * @param risk PR に書くのと同じ判定の、変更の危険度。働くかの判断と、記録の `forcedReason` に使う。決めなかった実行は undefined。
 * @param verifiedChecks 検証が、このコミットで通した、設定の検証。検証は、すべて通ったときだけ、ここに進む。名前を、頼みに渡す。
 */
export async function reviewBeforePullRequest(
  context: RunContext,
  head: string,
  diff: readonly TreeDiffEntry[] | undefined,
  risk: RiskAssessment | undefined,
  verifiedChecks: readonly { readonly name: string }[],
): Promise<void> {
  const { deps, run, item } = context;
  // レビューを見送っても、着いたことは残す。残さないと、ほかのサブ項目が、最後のサブ項目にならない。
  const siblings = recordChildArrival(context, head);
  // 指摘を直した先頭は、レビューも直しも済んでいる。一時停止の後に、同じ実行が、直したコミットで入り直しても、レビューをやり直さない。
  if (hasFixedHead(deps.prePrReviews.listFixesByRun(run.id), head)) return;
  const enabled = deps.settings.get().prePrReview;
  const highRisk = risk?.tier === "high";
  const pattern = patternOfRun(run, item.kind);
  if (!patternHasStage(pattern, "pre_pr_review")) {
    recordReviewNotRun(context, head);
    return;
  }
  const measure = measureOf(context);
  const design = reviewDesignOf(deps, run, item.id);
  const aspects = aspectsOf({
    files: (diff ?? []).map(({ path }) => path),
    sections: design?.sections ?? null,
  });
  // 設定の判断より先に確かめる。レビューの後に設定を切って再開したとき、ミューテーションテストの結果を、流さなかった記録で置き換えないため。
  const recordedReviews = deps.prePrReviews.listByRun(run.id);
  if (recordedReviews.some((one) => one.headSha === head)) {
    return;
  }
  const forcedReason = forcedReasonOf({
    enabled,
    highRisk,
    hasCriteria: measure.acceptanceCriteria.length > 0,
  });
  if (!enabled && forcedReason === null) {
    recordReviewNotRun(context, head);
    return;
  }
  // 作業のフォルダの外を読んだ数。起動のたびに、確かめが知らせる分を足す。
  let outsideReads = 0;
  const record = (
    result: Outcome,
    spent: { readonly costUsd: number; readonly activeMs: number },
  ) => {
    deps.prePrReviews.record(
      recordOf(
        {
          runId: run.id,
          headSha: head,
          ...spent,
          outsideReadCount: outsideReads,
          forcedReason,
          ...(lastToArrive(siblings) ? { lastChild: true } : {}),
          createdAt: deps.clock.now(),
        },
        result,
      ),
    );
    // 数だけを残す。読んだ場所は、エージェントの出力なので、ログに残さない。
    if (outsideReads > 0) {
      deps.logError(
        `The pre-PR review of run ${run.id} read outside the worktree:`,
        outsideReads,
      );
    }
  };
  const skipped = prePrReviewSkipReason({
    empty: diff?.length === 0,
    budgetLeftUsd: leftOf(() => context.usage.budgetLeft()),
    timeLeftMs: leftOf(() => context.usage.timeLeft()),
  });
  if (skipped !== undefined) {
    // 見送りの記録より先に書く。見送りの記録があるコミットは、次の入口が何もしないので、後だと、間で止まったときに抜ける。
    recordReviewNotRun(context, head);
    record(
      { outcome: "skipped", reason: skipped },
      { costUsd: 0, activeMs: 0 },
    );
    return;
  }
  // 記録した分だけを、このレビューの前の分とする。記録がない途中の入口が使った分は、含めない。
  // 含めると、入口のたびに上限が積み上がる。記録のない分は、次に記録する費用に入る。
  const recorded = {
    costUsd: sum(recordedReviews.map((one) => one.costUsd)),
    activeMs: sum(recordedReviews.map((one) => one.activeMs)),
  };
  const finish = (result: Outcome) => {
    const after = roleUsageOf(context, ROLE);
    record(result, {
      costUsd: after.costUsd - recorded.costUsd,
      activeMs: after.activeMs - recorded.activeMs,
    });
  };
  // レビューの失敗として受けないよう、`try` の外で流す。作業のフォルダを戻せない失敗は、実行の失敗にするため。
  const survivors = await runMutationTest(context, head);
  try {
    finish(
      await review(
        context,
        {
          head,
          recorded,
          measure,
          design,
          aspects,
          verifiedChecks,
          survivors,
          siblings,
        },
        (count) => {
          outsideReads += count;
        },
      ),
    );
  } catch (error) {
    const failed = failureOf(error);
    if (failed === undefined) throw error;
    deps.logError(
      `The pre-PR review of run ${run.id} did not finish:`,
      failed.log,
    );
    finish({ outcome: "failed", reason: failed.reason });
  }
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

// 起動の例外のうち、記録して進めるもの。実行の上限か、レビューの上限か、エージェントの誤り。
// 一時停止、中止、利用の上限などは、undefined を返し、呼ぶ側が、そのまま通す。
// `log` は、ログに残す文。理由と、実行の失敗の種類だけである。エージェントの文は含めない。
// 種類が `extension_mismatch` のときだけ、食い違いの内容を足す。ファクトリーが自分で書いた文だからである。
function failureOf(
  error: unknown,
):
  | { readonly reason: PrePrReviewFailureReason; readonly log: string }
  | undefined {
  if (error instanceof SessionCapReached) {
    const reason = error.limit === "budget" ? "budget_cap" : "time_cap";
    return { reason, log: `reason=${reason}` };
  }
  if (error instanceof RunFailure) {
    const reason = reasonOf(error.kind);
    const log = `reason=${reason} kind=${error.kind}`;
    return {
      reason,
      log:
        error.kind === "extension_mismatch"
          ? `${log} detail=${error.message}`
          : log,
    };
  }
  return undefined;
}

function reasonOf(kind: FailureKind): PrePrReviewFailureReason {
  switch (kind) {
    case "budget_exceeded":
    case "time_exceeded":
      return "run_limit";
    case "extension_mismatch":
      return "extension_mismatch";
    default:
      return "agent_error";
  }
}

// 差分のパッチを書き、新しいセッションで読ませて、報告を書かせる。
// パッチを書けなければ、`diff_unreadable`。形に沿った報告を、2回頼んでも得られなければ、`no_report`。
async function review(
  context: RunContext,
  target: {
    readonly head: string;
    readonly recorded: { readonly costUsd: number; readonly activeMs: number };
    readonly measure: ApprovedMeasure;
    readonly design: ReviewDesign | null;
    readonly aspects: readonly ReviewAspect[];
    readonly verifiedChecks: readonly { readonly name: string }[];
    readonly survivors: Survivors | undefined;
    readonly siblings: readonly SplitSibling[];
  },
  onOutsideReads: (count: number) => void,
): Promise<Extract<Outcome, { outcome: "reviewed" | "failed" }>> {
  const { head, recorded, measure, design, aspects } = target;
  const { verifiedChecks, survivors, siblings } = target;
  const { acceptanceCriteria: criteria, constraints } = measure;
  const { deps, run, item } = context;
  const patchPath = `${deps.dirs.runs}/${run.id}/${PATCH_FILE}`;
  try {
    // 空かどうかを測った差分(`treeDiff`)と同じ起点(`configSha`)から書く。別の起点だと、見送りの判断と、レビューが読む変更が、食い違う。
    await deps.git.writePatch(context.worktree, context.configSha, patchPath);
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
  const nameUses = await collectNameUses(context, {
    from: changesBaseOf(context),
    to: head,
  });
  const combined = await collectCombinedChanges(context, siblings, head);
  // 上限は、役割の合計に掛かる。記録した前のレビューの分の上に、このレビューの分を足す。
  // 記録のない中断した入口の分は足さないので、入口をやり直しても、上限は1回分である。
  const session = context.secondarySession(ROLE, {
    cap: {
      budgetUsd: recorded.costUsd + PRE_PR_REVIEW_LIMITS.capUsd,
      timeMs: recorded.activeMs + PRE_PR_REVIEW_LIMITS.capMs,
    },
    fresh: true,
    onReadAudit: (audit) => onOutsideReads(audit?.outside ?? 0),
  });
  // 読む起動も、報告を書く起動も、役割の目的で動く。
  const purpose = launchPurposeOfRole(ROLE);
  // パッチは、実行のフォルダに置くので、作業のフォルダの外にある。外を読んだ数に入れない。
  await session.read(
    preReviewPrompt(
      {
        item,
        patchPath,
        headSha: head,
        criteria,
        constraints,
        inherited: measure.inherited === true,
        basis: { ...measure, design },
        aspects,
        verifiedChecks,
        survivors,
        nameUses,
        combined,
      },
      () => deps.ids.generate(),
    ),
    purpose,
    [patchPath, ...patchFilesOf(combined)],
  );
  // 方式は、読むだけ。コードは動かしていない。
  const facts = {
    headSha: head,
    mode: "read_only",
    executed: false,
    ranCommand: false,
    stopReason: null,
    // CI は、PR ができてから動く。
    ciFailed: false,
    aspects,
  } as const;
  for (const retry of [false, true]) {
    const answered = await askInForm(session, {
      prompt: async (form) =>
        preReviewReportPrompt(
          retry,
          criteria.length > 0,
          verifiedChecks.length > 0,
          form,
          aspects,
        ),
      jsonSchema: deps.reviewReport.jsonSchema,
      purpose,
    });
    const report = deps.reviewReport.parse(answered.value, facts);
    if (report !== undefined) return { outcome: "reviewed", report };
  }
  return { outcome: "failed", reason: "no_report" };
}
