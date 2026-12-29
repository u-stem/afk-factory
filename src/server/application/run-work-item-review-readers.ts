import { countLinesAt } from "@/server/application/code-lines";
import type {
  ReviewedHead,
  ReviewReaderRepository,
} from "@/server/application/ports/review-reader-repository";
import { askInForm } from "@/server/application/run-work-item-answer";
import {
  type AgentSession,
  limitStopOf,
  roleUsageOf,
  type RunContext,
  RunFailure,
  runLeftOf,
} from "@/server/application/run-work-item-context";
import {
  coordinationPrompt,
  coordinationReportPrompt,
} from "@/server/application/run-work-item-coordination-prompts";
import {
  preReviewPrompt,
  preReviewReportPrompt,
} from "@/server/application/run-work-item-pre-review-prompts";
import {
  type CombinedChanges,
  patchFilesOf,
} from "@/server/application/run-work-item-siblings";
import type { ApprovedMeasure } from "@/server/application/split-parent-records";
import type { Survivors } from "@/server/domain/mutation-test";
import type { NameUses } from "@/server/domain/name-uses";
import type { ReviewDesign } from "@/server/domain/origin-request";
import {
  PRE_PR_REVIEW_LIMITS,
  type PrePrReviewFailureReason,
} from "@/server/domain/pre-pr-review";
import {
  PRE_PR_FIX_LIMITS,
  prePrFixNeed,
} from "@/server/domain/pre-pr-review-fix";
import type { ReviewReport } from "@/server/domain/pull-request-review";
import {
  REVIEW_ASPECT_STANCES,
  REVIEW_ASPECTS,
  type ReviewAspect,
} from "@/server/domain/review-aspect";
import {
  applyCoordination,
  combineReports,
  type Coordination,
  findingsOf,
  withUnread,
} from "@/server/domain/review-coordination";
import {
  covers,
  least,
  minus,
  type PlannedReader,
  planReaders,
  REVIEW_READER_LIMITS,
  type ReviewReader,
  type Spend,
  unreadAspects,
} from "@/server/domain/review-readers";
import {
  launchPurposeOfRole,
  type SecondarySessionRole,
} from "@/server/domain/run-session";
import {
  capFrom,
  type GrantedCap,
  grantedCap,
  grantOf,
} from "@/server/domain/stage-cap";

const ROLE: SecondarySessionRole = "pre_review";

/** 読み手に渡す材料。 */
export type ReadingTarget = {
  /** レビューする、検証済みのコミット。 */
  readonly head: string;
  /** 記録した前のレビューが使った分。役割の合計から、このレビューの分を分けるのに使う。 */
  readonly recorded: Spend;
  readonly measure: ApprovedMeasure;
  readonly design: ReviewDesign | null;
  /** 変更に当てはまる観点。 */
  readonly aspects: readonly ReviewAspect[];
  readonly verifiedChecks: readonly { readonly name: string }[];
  readonly survivors: Survivors | undefined;
  /** 変更のパッチのファイルの絶対パス。 */
  readonly patchPath: string;
  readonly nameUses: NameUses | null;
  readonly combined: CombinedChanges | null;
  /** 設計に添えた画面の見本の、ファイルの絶対パス。なければ undefined。 */
  readonly mockupFile: string | undefined;
  /** 実装したエージェントが書いた、値の表のファイルの絶対パス。なければ undefined。 */
  readonly valueTableFile: string | undefined;
};

type FinishedReader = Extract<ReviewReader, { outcome: "finished" }>;

/**
 * 変更を、当てはまる観点の読み手に読ませ、1つの報告にする。
 *
 * 観点が増えなければ、読み手は1人で、その報告をそのまま返す。
 * 増えたときは、いつもの観点を見る読み手の後に、足した読み手を1人ずつ順に起こし、最後に、まとめ役が重なりを整理して、起きない指摘を落とす。
 * 同時には起こさない。費用を役割の合計で数え、止める合図を1つの起動に送るためである。
 *
 * 割り振りは、1人目を起こす前に決めて残す。一時停止の後に入り直した実行は、終えた読み手の結果を使い、残りから続ける。
 * 足した読み手は、残りがあるときだけ起こす。起こせなかったか、終えられなかった読み手の観点は、見ていないものとして残し、レビューは続ける。
 * いつもの読み手が終えられなければ、レビューの失敗にする。まとめ役が終えられなければ、まとめる前の指摘をそのまま使う。
 *
 * @param context 検証を通った実行。
 * @param target 読む材料。
 * @param onOutsideReads 作業のフォルダの外を読んだ数を受け取る。読む起動ごとに呼ぶ。
 * @returns 報告か、終えられなかった理由。
 */
export async function readChange(
  context: RunContext,
  target: ReadingTarget,
  onOutsideReads: (count: number) => void,
): Promise<
  | { readonly outcome: "reviewed"; readonly report: ReviewReport }
  | { readonly outcome: "failed"; readonly reason: PrePrReviewFailureReason }
> {
  const { deps, run } = context;
  const at = { runId: run.id, headSha: target.head };
  if (deps.reviewReaders.list(at).length === 0) {
    deps.reviewReaders.plan(
      at,
      planReaders(target.aspects, leftForReview(context, target.recorded).left),
      deps.clock.now(),
    );
  }
  const planned = deps.reviewReaders.list(at);
  // 終えた読み手の分までを、次の読み手の前の分とする。途中で止まった読み手の分は、その読み手の上限に入る。
  let before = target.recorded;
  const finished: FinishedReader[] = [];
  for (const one of planned) {
    const reader =
      one.outcome === "planned"
        ? await readAs(context, target, one, planned, before, onOutsideReads)
        : one;
    if (one.outcome === "planned") deps.reviewReaders.finish(at, reader);
    before = plus(before, reader);
    if (reader.outcome === "finished") finished.push(reader);
    if (reader.outcome === "failed" && reader.index === 0) {
      return { outcome: "failed", reason: reader.reason };
    }
  }
  const reports = finished.map(({ report }) => report);
  const unread = unreadAspects(deps.reviewReaders.list(at));
  const [only, ...others] = reports;
  if (only !== undefined && others.length === 0) {
    return { outcome: "reviewed", report: withUnread(only, unread) };
  }
  const coordinated = await coordinate(
    context,
    target,
    reports,
    before,
    onOutsideReads,
  );
  const read = REVIEW_ASPECTS.filter((aspect) =>
    finished.some(({ aspects }) => aspects.includes(aspect)),
  );
  const report = combineReports(
    reports,
    coordinated ?? null,
    factsOf(target.head, read),
  );
  return report === undefined
    ? { outcome: "failed", reason: "no_report" }
    : { outcome: "reviewed", report: withUnread(report, unread) };
}

const plus = (a: Spend, b: Spend): Spend => ({
  costUsd: a.costUsd + b.costUsd,
  activeMs: a.activeMs + b.activeMs,
});

// いつもの読み手のほかに使ってよい残り。レビュー全体の上限から使った分を引いた残りと、実行の残りから、後の段の分を引いたものの、小さいほう。
// 後の段は、指摘の直しと、PR の文である。読み手を足したために、見つけた指摘を直せなくなることを防ぐ。
// 直しの分は、上限でなく、始めるのに要る額(`leastUsd`)にする。上限まで取っておくと、読み手が減り、見つける力が落ちるためである。
// どちらの残りで決まったかも要るので、全体の残り(`stage`)と実行の残り(`run`)も返す。
function leftForReview(
  context: RunContext,
  recorded: Spend,
): { readonly left: Spend; readonly stage: Spend; readonly run: Spend } {
  const { prePrFix, prePrReviewTotal } = context.stageLimits;
  const fix = prePrFixNeed(prePrFix);
  const { reserveUsd, reserveMs } = PRE_PR_FIX_LIMITS;
  const used = minus(roleUsageOf(context, ROLE), recorded);
  const total = {
    costUsd: prePrReviewTotal.capUsd,
    activeMs: prePrReviewTotal.capMs,
  };
  const { budgetUsd, timeMs } = runLeftOf(context);
  const stage = minus(total, used);
  const run = {
    costUsd: budgetUsd - fix.capUsd - reserveUsd,
    activeMs: timeMs - fix.capMs - reserveMs,
  };
  return { left: least(stage, run), stage, run };
}

// 決まった上限と、全体の残りと、実行の残りの、いちばん小さいものを、足した読み手かまとめ役に渡す。
// `room` は、残りから、後に取り置く分を引き、止まる前に使った分を戻す。上限は、止まる前の分も含めて掛かるためである。
function sharedCap(
  fixed: Spend,
  { stage, run }: { readonly stage: Spend; readonly run: Spend },
  room: (left: Spend) => Spend,
): GrantedCap {
  const own = least(fixed, room(stage));
  const cap = least(own, room(run));
  return grantOf(cap.costUsd, cap.activeMs, {
    budget: cap.costUsd < own.costUsd ? "run" : "stage",
    time: cap.activeMs < own.activeMs ? "run" : "stage",
  });
}

// いつもの読み手に渡す上限。PR の文を書かせる分を、実行の残りに取っておく。
function firstReaderCap(context: RunContext, spent: Spend): GrantedCap {
  return grantedCap(context.stageLimits.prePrReview, {
    spent,
    left: runLeftOf(context),
    reserve: PRE_PR_REVIEW_LIMITS,
  });
}

// 方式は、読むだけ。コードは動かしていない。CI は、PR ができてから動く。
const factsOf = (headSha: string, aspects: readonly ReviewAspect[]) =>
  ({
    headSha,
    mode: "read_only",
    executed: false,
    ranCommand: false,
    stopReason: null,
    ciFailed: false,
    aspects,
  }) as const;

// 新しいセッションを開く。上限は、役割の合計に掛かるので、前の読み手までの分に足す。
function openSession(
  context: RunContext,
  before: Spend,
  cap: GrantedCap,
  onOutsideReads: (count: number) => void,
): AgentSession {
  return context.secondarySession(ROLE, {
    cap: capFrom(cap, before),
    // 前の読み手の会話を、引き継がせない。同じ思い込みで読ませないため。
    fresh: true,
    onReadAudit: (audit) => onOutsideReads(audit?.outside ?? 0),
  });
}

// 起動を流し、終えられなかったときは、記録して進める理由を返す。一時停止、中止、利用の上限は、そのまま投げる。
async function untilFailure<T>(
  context: RunContext,
  part: string,
  read: () => Promise<T | undefined>,
): Promise<
  | { readonly kind: "read"; readonly value: T }
  | { readonly kind: "failed"; readonly reason: PrePrReviewFailureReason }
> {
  try {
    const value = await read();
    return value === undefined
      ? { kind: "failed", reason: "no_report" }
      : { kind: "read", value };
  } catch (error) {
    const failed = failureOf(error);
    if (failed === undefined) throw error;
    context.deps.logError(
      `The ${part}pre-PR review of run ${context.run.id} did not finish:`,
      failed.log,
    );
    return { kind: "failed", reason: failed.reason };
  }
}

// 読み手1人に読ませ、結果を返す。
async function readAs(
  context: RunContext,
  target: ReadingTarget,
  { index, aspects }: PlannedReader,
  planned: readonly (PlannedReader | ReviewReader)[],
  before: Spend,
  onOutsideReads: (count: number) => void,
): Promise<ReviewReader> {
  const { extra, coordinator, least: needed } = REVIEW_READER_LIMITS;
  const isExtra = index > 0;
  // まとめ役の分は、先に取り置く。
  const left = leftForReview(context, target.recorded);
  const spare = minus(left.left, coordinator);
  // この読み手が、一時停止の前に使った分。`spare` からは、もう引いてある。
  const spentBefore = minus(roleUsageOf(context, ROLE), before);
  if (isExtra && !covers(spare, needed)) {
    return {
      index,
      aspects,
      ...spentBefore,
      outcome: "not_started",
      reason: null,
      report: null,
    };
  }
  const session = openSession(
    context,
    before,
    isExtra
      ? sharedCap(extra, left, (one) =>
          plus(minus(one, coordinator), spentBefore),
        )
      : firstReaderCap(context, spentBefore),
    onOutsideReads,
  );
  const part = isExtra ? `${aspects.join(" and ")} reader of the ` : "";
  const read = await untilFailure(context, part, () =>
    askReader(context, session, target, {
      aspects,
      extra: isExtra,
      others: planned.flatMap((one) =>
        one.index === index ? [] : one.aspects,
      ),
    }),
  );
  const spent = minus(roleUsageOf(context, ROLE), before);
  const reader = { index, aspects, ...spent };
  return read.kind === "read"
    ? { ...reader, outcome: "finished", reason: null, report: read.value }
    : { ...reader, outcome: "failed", reason: read.reason, report: null };
}

// 変更を読ませ、報告を書かせる。形に沿った報告を、2回頼んでも得られなければ undefined。
async function askReader(
  context: RunContext,
  session: AgentSession,
  target: ReadingTarget,
  reader: {
    readonly aspects: readonly ReviewAspect[];
    readonly extra: boolean;
    readonly others: readonly ReviewAspect[];
  },
): Promise<ReviewReport | undefined> {
  const { deps, item } = context;
  const { head, measure, patchPath, verifiedChecks } = target;
  const { aspects, extra, others } = reader;
  const { acceptanceCriteria: criteria, constraints } = measure;
  // ほかのサブタスクの変更と、生き残った変異と、値の表は、いつもの読み手だけに渡す。
  const combined = extra ? null : target.combined;
  const valueTableFile = extra ? undefined : target.valueTableFile;
  // 画面の見本は、設計した人か、使う人の立場を受け持つ読み手だけに渡す。
  const mockupFile = aspects.some((one) => one === "design" || one === "ui")
    ? target.mockupFile
    : undefined;
  // 読む起動も、報告を書く起動も、役割の目的で動く。
  const purpose = launchPurposeOfRole(ROLE);
  // パッチと見本と表は、実行のフォルダに置くので、作業のフォルダの外にある。外を読んだ数に入れない。
  await session.read(
    preReviewPrompt(
      {
        item,
        patchPath,
        headSha: head,
        criteria,
        constraints,
        inherited: measure.inherited === true,
        // 設計は長いので、設計した人の立場で読む読み手だけに渡す。見本を渡す読み手には、食い違いを設計の文で決められるように、設計も渡す。
        basis: {
          ...measure,
          design:
            aspects.includes("design") || mockupFile !== undefined
              ? target.design
              : null,
          mockupFile,
        },
        aspects,
        methods: context.methods,
        verifiedChecks,
        survivors: extra ? undefined : target.survivors,
        nameUses: target.nameUses,
        combined,
        valueTableFile,
        extra,
        others,
      },
      () => deps.ids.generate(),
    ),
    purpose,
    [
      patchPath,
      ...patchFilesOf(combined),
      ...(mockupFile === undefined ? [] : [mockupFile]),
      ...(valueTableFile === undefined ? [] : [valueTableFile]),
    ],
  );
  const facts = factsOf(head, aspects);
  for (const retry of [false, true]) {
    const answered = await askInForm(session, {
      prompt: async (form) =>
        preReviewReportPrompt(
          retry,
          criteria.length > 0 && !extra,
          verifiedChecks.length > 0,
          form,
          aspects,
        ),
      jsonSchema: deps.reviewReport.jsonSchema,
      purpose,
    });
    const report = deps.reviewReport.parse(answered.value, facts);
    if (report !== undefined) return withOnlyAspect(report, aspects);
  }
  return undefined;
}

// 観点が1つだけの読み手の指摘は、観点の答えが読めなくても、その観点で気づいたものである。
function withOnlyAspect(
  report: ReviewReport,
  aspects: readonly ReviewAspect[],
): ReviewReport {
  const [only, ...rest] = aspects;
  return only === undefined || rest.length > 0
    ? report
    : {
        ...report,
        findings: report.findings.map((finding) => ({
          ...finding,
          aspect: only,
        })),
      };
}

// まとめ役に、指摘を確かめてまとめさせ、結果を残す。指摘が1件もなければ、起こさない。
// 終えられなかったときと、残りが足りないときは、undefined を返す。呼ぶ側が、まとめる前の指摘を使う。
async function coordinate(
  context: RunContext,
  target: ReadingTarget,
  reports: readonly ReviewReport[],
  before: Spend,
  onOutsideReads: (count: number) => void,
) {
  const { deps, run } = context;
  const findings = findingsOf(reports);
  if (findings.length === 0) return undefined;
  const save = (coordination: Coordination, spent: Spend) => {
    deps.reviewReaders.saveCoordination(
      { runId: run.id, headSha: target.head },
      { coordination, ...spent },
    );
  };
  const { coordinator, coordinatorLeast } = REVIEW_READER_LIMITS;
  const left = leftForReview(context, target.recorded);
  // 一時停止の前に、まとめ役が使った分。
  const spentBefore = minus(roleUsageOf(context, ROLE), before);
  if (!covers(left.left, coordinatorLeast)) {
    save({ outcome: "not_started" }, spentBefore);
    return undefined;
  }
  const session = openSession(
    context,
    before,
    sharedCap(coordinator, left, (one) => plus(one, spentBefore)),
    onOutsideReads,
  );
  const asked = await untilFailure(context, "coordinator of the ", () =>
    askCoordinator(context, session, target, reports),
  );
  const spent = minus(roleUsageOf(context, ROLE), before);
  if (asked.kind === "failed") {
    save({ outcome: "failed", reason: asked.reason }, spent);
    return undefined;
  }
  const answer = asked.value;
  const lines = await countLinesAt(
    context,
    target.head,
    answer.dropped.flatMap(({ path }) => (path === null ? [] : [path])),
  );
  const applied = applyCoordination(findings, answer, lines);
  save(
    { outcome: "finished", dropped: applied.dropped, merged: applied.merged },
    spent,
  );
  return { summary: answer.summary, findings: applied.findings };
}

// 指摘を確かめさせ、答えを書かせる。概要のある答えを、2回頼んでも得られなければ undefined。
async function askCoordinator(
  context: RunContext,
  session: AgentSession,
  target: ReadingTarget,
  reports: readonly ReviewReport[],
) {
  const { deps, item } = context;
  const { acceptanceCriteria: criteria, constraints } = target.measure;
  const purpose = launchPurposeOfRole(ROLE);
  await session.read(
    coordinationPrompt(
      {
        item,
        patchPath: target.patchPath,
        headSha: target.head,
        criteria,
        constraints,
        reports,
        findings: findingsOf(reports),
      },
      () => deps.ids.generate(),
    ),
    purpose,
    [target.patchPath],
  );
  for (const retry of [false, true]) {
    const answered = await askInForm(session, {
      prompt: async (form) =>
        coordinationReportPrompt(retry, criteria.length > 0, form),
      jsonSchema: deps.reviewCoordination.jsonSchema,
      purpose,
    });
    const answer = deps.reviewCoordination.parse(answered.value);
    if (answer !== undefined && answer.summary.trim() !== "") return answer;
  }
  return undefined;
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
  const limit = limitStopOf(error);
  if (limit !== undefined) return { reason: limit, log: `reason=${limit}` };
  if (error instanceof RunFailure) {
    const reason =
      error.kind === "extension_mismatch" ? error.kind : "agent_error";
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

/**
 * 記録の行。終えたレビューの、見ていない観点と、まとめられなかったこと。
 *
 * 読み手の1人が終えられなくても、レビューは終えたものとして進む。読む人が、すべての立場で読んだと思わないようにする。
 *
 * @param readers 読み手とまとめ役の記録。
 * @param at レビューした実行とコミット。
 * @param atCreation PR を作ったときのこととして書くか。修正の実行が、PR を作った実行の記録を書くときに使う。
 * @returns 記録の行。すべての観点を見て、まとめ終えたレビューと、読み手の記録を持たないレビューは、空。
 */
export function partialReviewLines(
  readers: Pick<ReviewReaderRepository, "list" | "findCoordination">,
  at: ReviewedHead,
  atCreation: boolean,
): string[] {
  const when = atCreation ? "PR を作ったとき、" : "";
  const unread = unreadAspects(readers.list(at));
  const coordination = readers.findCoordination(at)?.coordination;
  return [
    ...(unread.length === 0
      ? []
      : [
          `PR 前のレビュー: ${when}次の立場では読めませんでした（${unread.map((aspect) => REVIEW_ASPECT_STANCES[aspect]).join("、")}）`,
        ]),
    ...(coordination === undefined || coordination.outcome === "finished"
      ? []
      : [
          `PR 前のレビュー: ${when}立場ごとの指摘を確かめてまとめる段を、終えられませんでした`,
        ]),
  ];
}
