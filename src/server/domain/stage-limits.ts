import { DESIGN_LIMITS } from "@/server/domain/design";
import { MOCKUP_LIMITS } from "@/server/domain/design-mockup";
import {
  DESIGN_REFUTATION_LIMITS,
  REFUTATION_ANSWER_LIMIT,
} from "@/server/domain/design-refutation";
import {
  GATE_DOCUMENT_NAMES,
  GATE_DOCUMENTS,
  type GateDocument,
  limitsWhileWriting,
} from "@/server/domain/gate-document";
import { isOneOf } from "@/server/domain/is-one-of";
import { CLAIM_CHECK_LIMITS } from "@/server/domain/pr-claim-check";
import { PRE_PR_REVIEW_LIMITS } from "@/server/domain/pre-pr-review";
import {
  PRE_PR_FIX_LIMITS,
  prePrFixNeed,
} from "@/server/domain/pre-pr-review-fix";
import { REQUIREMENTS_LIMITS } from "@/server/domain/requirements";
import { REVIEW_READER_LIMITS } from "@/server/domain/review-readers";
import {
  type FailureKind,
  limitKindOf,
  type RunPhase,
} from "@/server/domain/run";
import {
  LIMIT_KINDS,
  LIMIT_OWNERS,
  type LimitKind,
  type LimitOwner,
  type StageLimit,
  type StageReserve,
} from "@/server/domain/stage-cap";

/**
 * 金額と時間の上限を設定で変えられる工程。画面の並びでもある。
 *
 * - `requirements`: 要件
 * - `design`: 設計
 * - `refutation`: 設計の反証
 * - `refutationAnswer`: 反論への答え
 * - `mockup`: 画面の見本
 * - `prePrReview`: PR 前のレビューの読み手1人
 * - `prePrReviewTotal`: PR 前のレビューを分けて読むときの、全体
 * - `prePrFix`: PR 前のレビューの指摘の直し
 * - `claimCheck`: PR の本文の主張の判定
 */
export const LIMITED_STAGES = [
  "requirements",
  "design",
  "refutation",
  "refutationAnswer",
  "mockup",
  "prePrReview",
  "prePrReviewTotal",
  "prePrFix",
  "claimCheck",
] as const;

export type LimitedStage = (typeof LIMITED_STAGES)[number];

/** 工程の金額の上限(米ドル)の、設定の項目名。 */
type StageBudgetKey = `${LimitedStage}BudgetUsd`;

/** 工程の時間の上限(分)の、設定の項目名。 */
type StageTimeKey = `${LimitedStage}TimeMinutes`;

/** 工程の上限の、設定の項目名。 */
export type StageLimitKey = StageBudgetKey | StageTimeKey;

/** 工程の上限の、設定の値。 */
export type StageLimitSettings = Readonly<Record<StageLimitKey, number>>;

const budgetKeyOf = (stage: LimitedStage) => `${stage}BudgetUsd` as const;
const timeKeyOf = (stage: LimitedStage) => `${stage}TimeMinutes` as const;

/** 工程の上限の、設定の項目名のすべて。 */
export const STAGE_LIMIT_KEYS: readonly StageLimitKey[] =
  LIMITED_STAGES.flatMap((stage) => [budgetKeyOf(stage), timeKeyOf(stage)]);

const MINUTE_MS = 60_000;

/** 工程の上限の既定。値は、工程ごとの定数が持つ。 */
export const DEFAULT_STAGE_LIMIT_SETTINGS: StageLimitSettings = {
  requirementsBudgetUsd: REQUIREMENTS_LIMITS.capUsd,
  requirementsTimeMinutes: REQUIREMENTS_LIMITS.capMs / MINUTE_MS,
  designBudgetUsd: DESIGN_LIMITS.capUsd,
  designTimeMinutes: DESIGN_LIMITS.capMs / MINUTE_MS,
  refutationBudgetUsd: DESIGN_REFUTATION_LIMITS.capUsd,
  refutationTimeMinutes: DESIGN_REFUTATION_LIMITS.capMs / MINUTE_MS,
  refutationAnswerBudgetUsd: REFUTATION_ANSWER_LIMIT.capUsd,
  refutationAnswerTimeMinutes: REFUTATION_ANSWER_LIMIT.capMs / MINUTE_MS,
  mockupBudgetUsd: MOCKUP_LIMITS.capUsd,
  mockupTimeMinutes: MOCKUP_LIMITS.capMs / MINUTE_MS,
  prePrReviewBudgetUsd: PRE_PR_REVIEW_LIMITS.capUsd,
  prePrReviewTimeMinutes: PRE_PR_REVIEW_LIMITS.capMs / MINUTE_MS,
  prePrReviewTotalBudgetUsd: REVIEW_READER_LIMITS.total.costUsd,
  prePrReviewTotalTimeMinutes: REVIEW_READER_LIMITS.total.activeMs / MINUTE_MS,
  prePrFixBudgetUsd: PRE_PR_FIX_LIMITS.capUsd,
  prePrFixTimeMinutes: PRE_PR_FIX_LIMITS.capMs / MINUTE_MS,
  claimCheckBudgetUsd: CLAIM_CHECK_LIMITS.capUsd,
  claimCheckTimeMinutes: CLAIM_CHECK_LIMITS.capMs / MINUTE_MS,
};

/**
 * 工程の上限の範囲。
 *
 * 上端は、1回の実行の上限の最大と同じである。それより大きい値は、効くことがないため。
 * 0 は断る。要件と設計は必ず失敗し、レビューには別に入切の設定があるため。
 */
export const STAGE_LIMIT_RANGES = {
  budgetUsd: { min: 0.1, max: 100, integer: false },
  timeMinutes: { min: 1, max: 480, integer: true },
} as const;

/** 工程の上限の項目ごとの、範囲の決まり。 */
export const STAGE_LIMIT_RULES = LIMITED_STAGES.flatMap((stage) => [
  { field: budgetKeyOf(stage), ...STAGE_LIMIT_RANGES.budgetUsd },
  { field: timeKeyOf(stage), ...STAGE_LIMIT_RANGES.timeMinutes },
]);

/** 工程ごとの、効いている上限。 */
export type StageLimits = Readonly<Record<LimitedStage, StageLimit>>;

/**
 * 設定から、工程ごとに効く上限を作る。
 *
 * 分けて読むレビューの全体が、1人の上限より小さいときは、大きいほうを全体にする。1人目が全体を超えて読むことを、防ぐため。
 *
 * @param settings 工程の上限の設定。
 */
export function stageLimitsOf(settings: StageLimitSettings): StageLimits {
  const of = (stage: LimitedStage): StageLimit => ({
    capUsd: settings[budgetKeyOf(stage)],
    capMs: settings[timeKeyOf(stage)] * MINUTE_MS,
  });
  const [reader, total] = [of("prePrReview"), of("prePrReviewTotal")];
  return {
    requirements: of("requirements"),
    design: of("design"),
    refutation: of("refutation"),
    refutationAnswer: of("refutationAnswer"),
    mockup: of("mockup"),
    prePrReview: reader,
    prePrReviewTotal: {
      capUsd: Math.max(reader.capUsd, total.capUsd),
      capMs: Math.max(reader.capMs, total.capMs),
    },
    prePrFix: of("prePrFix"),
    claimCheck: of("claimCheck"),
  };
}

/**
 * 工程を始めるのに要る実行の残りの、金額か時間の片方の材料。
 *
 * 要る額は、`parts` の工程ごとの、上限と `most` の小さいほうの合計に、`reserve` を足した額である。
 * `exclusive` が真なら、ちょうどその額では始められない。
 */
type StageStartNeed = {
  readonly parts: readonly {
    readonly stage: LimitedStage;
    /** 上限のうち、始めるのに要るものとして数える最大。上限を上げても、見送りを増やさないためである。 */
    readonly most: number;
  }[];
  readonly reserve: number;
  readonly exclusive: boolean;
};

/** 始めるのに要る残りがある工程の、金額(米ドル)と時間(分)の材料。 */
export type StageStart = {
  readonly stage: LimitedStage;
  readonly budgetUsd: StageStartNeed;
  readonly timeMinutes: StageStartNeed;
};

function startOf(
  stage: LimitedStage,
  parts: readonly { readonly stage: LimitedStage; readonly most: StageLimit }[],
  reserve: StageReserve,
): StageStart {
  // 要る額の足りない工程がない工程(要件と設計)は、残りが予備を超えていれば、狭めた額で始まる。
  const exclusive = parts.length === 0;
  return {
    stage,
    budgetUsd: {
      parts: parts.map((part) => ({
        stage: part.stage,
        most: part.most.capUsd,
      })),
      reserve: reserve.reserveUsd,
      exclusive,
    },
    timeMinutes: {
      parts: parts.map((part) => ({
        stage: part.stage,
        most: part.most.capMs / MINUTE_MS,
      })),
      reserve: reserve.reserveMs / MINUTE_MS,
      exclusive,
    },
  };
}

/**
 * 工程を始めるのに要る残りの材料。画面が、始められない上限の組を、保存の前に知らせるために読む。
 *
 * 実行が使う条件(`documentCap`、`refutationSkipReason`、`mockupSkipReason`、`prePrReviewSkipReason`、`prePrFixSkipReason`)と同じ境目になることを、テストが確かめる。
 * 反論への答えと、本文の主張の判定は、残りによらず始めるので、持たない。分けて読むレビューの全体は、1人目の条件と同じなので、持たない。
 */
export const STAGE_STARTS: readonly StageStart[] = [
  startOf(
    "requirements",
    [],
    limitsWhileWriting("requirements", [], REQUIREMENTS_LIMITS),
  ),
  startOf("design", [], limitsWhileWriting("design", [], DESIGN_LIMITS)),
  startOf(
    "refutation",
    [
      { stage: "refutation", most: DESIGN_REFUTATION_LIMITS },
      { stage: "refutationAnswer", most: REFUTATION_ANSWER_LIMIT },
    ],
    DESIGN_REFUTATION_LIMITS,
  ),
  startOf("mockup", [{ stage: "mockup", most: MOCKUP_LIMITS }], MOCKUP_LIMITS),
  startOf(
    "prePrReview",
    [{ stage: "prePrReview", most: PRE_PR_REVIEW_LIMITS }],
    PRE_PR_REVIEW_LIMITS,
  ),
  startOf(
    "prePrFix",
    [{ stage: "prePrFix", most: prePrFixNeed(PRE_PR_FIX_LIMITS) }],
    PRE_PR_FIX_LIMITS,
  ),
];

/**
 * 既定と違う上限だけを、保存する形にする。
 *
 * @param settings 工程の上限の設定。
 * @returns 既定と違う項目。すべて既定なら null。
 */
export function stageLimitOverrides(
  settings: StageLimitSettings,
): Partial<StageLimitSettings> | null {
  const changed = STAGE_LIMIT_KEYS.filter(
    (key) => settings[key] !== DEFAULT_STAGE_LIMIT_SETTINGS[key],
  );
  return changed.length === 0
    ? null
    : Object.fromEntries(changed.map((key) => [key, settings[key]]));
}

/**
 * 保存した上書きを、既定に重ねる。
 *
 * 知らないキーは無視し、正の有限の数でない値は、そのキーだけ既定にする。読めない値を、無制限にしないため。
 * 範囲は見ない。後で範囲を変えても、保存した値がそのまま効くようにするため。
 *
 * @param stored 保存した値。組でなければ、すべて既定にする。
 */
export function restoreStageLimits(stored: unknown): StageLimitSettings {
  const saved = new Map<string, unknown>(
    typeof stored === "object" && stored !== null ? Object.entries(stored) : [],
  );
  const overrides = STAGE_LIMIT_KEYS.flatMap((key) => {
    const value = saved.get(key);
    return typeof value === "number" && Number.isFinite(value) && value > 0
      ? [[key, value] as const]
      : [];
  });
  return { ...DEFAULT_STAGE_LIMIT_SETTINGS, ...Object.fromEntries(overrides) };
}

/** 要件か設計の工程が、金額か時間の上限で実行を失敗にしたときの、届いた上限。額は持たない。後で設定を変えても、食い違わないようにするため。 */
export type LimitStop = {
  readonly stage: GateDocument;
  readonly limit: LimitKind;
  /** 工程の上限か、1回の実行の上限か。 */
  readonly owner: LimitOwner;
};

/**
 * 要件か設計の工程の失敗が、どの上限に届いたかを決める。
 *
 * @param run 実行が止まった段階と、失敗の種類。
 * @param owner 届いた上限の持ち主。
 * @returns 届いた上限。要件か設計の段階でないか、上限の失敗でなければ null。
 */
export function limitStopOfFailure(
  run: { readonly phase: RunPhase; readonly failureKind: FailureKind },
  owner: LimitOwner,
): LimitStop | null {
  const limit = limitKindOf(run.failureKind);
  const stage = GATE_DOCUMENT_NAMES.find(
    (document) => GATE_DOCUMENTS[document].phase === run.phase,
  );
  return limit === undefined || stage === undefined
    ? null
    : { stage, limit, owner };
}

/**
 * 保存した値を、届いた上限として読む。
 *
 * @param value 保存した値。
 * @returns 届いた上限。知らない値を1つでも持てば null。
 */
export function readLimitStop(value: unknown): LimitStop | null {
  if (typeof value !== "object" || value === null) return null;
  const { stage, limit, owner } = {
    stage: undefined,
    limit: undefined,
    owner: undefined,
    ...value,
  };
  return isOneOf(GATE_DOCUMENT_NAMES, stage) &&
    isOneOf(LIMIT_KINDS, limit) &&
    isOneOf(LIMIT_OWNERS, owner)
    ? { stage, limit, owner }
    : null;
}
