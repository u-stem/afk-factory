import type { Factory } from "@/shared/api-types";

/**
 * 金額と時間の上限を変えられる工程の並び。設定の行の並びでもある。
 *
 * サーバーの `LIMITED_STAGES`(src/server/domain/stage-limits.ts)と同じ並びである。層の向きで import できないので、同じ値かを、テストで確かめる。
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

/** 金額と時間の上限を変えられる工程。 */
export type LimitedStage = (typeof LIMITED_STAGES)[number];

/** 工程の呼び名。 */
export const LIMITED_STAGE_LABELS = {
  requirements: "要件",
  design: "設計",
  refutation: "設計の反証",
  refutationAnswer: "反論への答え",
  mockup: "画面のモックアップ",
  prePrReview: "PR 前のレビュー（1人）",
  prePrReviewTotal: "分けて読むレビューの全体",
  prePrFix: "指摘の直し",
  claimCheck: "本文の主張の判定",
} as const satisfies Record<LimitedStage, string>;

/** 設定の API が返す、工程の上限の既定、範囲、工程を始めるのに要る残りの材料。 */
export type LimitDefaults = Factory["limitDefaults"];

/** 工程の上限の、設定の項目名と値の組。 */
export type StageLimitValues = LimitDefaults["values"];

/** 工程の上限の、設定の項目名。 */
export type StageLimitKey = keyof StageLimitValues;

/** 1回の実行の上限。時間は分、金額は米ドル。 */
export type RunLimitValues = {
  readonly timeLimitMinutes: number;
  readonly budgetUsd: number;
};

type StageStart = LimitDefaults["starts"][number];
type StageStartNeed = StageStart["budgetUsd"];

/** 上限の種類。時間か、金額か。 */
type Kind = "TimeMinutes" | "BudgetUsd";

/** 工程の時間の上限の、設定の項目名。 */
export function stageTimeKey(stage: LimitedStage) {
  return `${stage}TimeMinutes` as const;
}

/** 工程の金額の上限の、設定の項目名。 */
export function stageBudgetKey(stage: LimitedStage) {
  return `${stage}BudgetUsd` as const;
}

/**
 * 設定の変更の履歴に出す、工程の上限の項目の呼び名。
 *
 * @returns 項目名ごとの、「設計の金額の上限（米ドル）」の形の名前。
 */
export function stageLimitHistoryLabels(): Readonly<Record<string, string>> {
  return Object.fromEntries(
    LIMITED_STAGES.flatMap((stage) => [
      [
        stageBudgetKey(stage),
        `${LIMITED_STAGE_LABELS[stage]}の金額の上限（米ドル）`,
      ],
      [stageTimeKey(stage), `${LIMITED_STAGE_LABELS[stage]}の時間の上限（分）`],
    ]),
  );
}

// 足し算の丸めで、`3.5000000000000004` のような文字にならないようにする。
function amountText(kind: Kind, value: number): string {
  return kind === "TimeMinutes"
    ? `${value}分`
    : `${Number(value.toFixed(2))}米ドル`;
}

/**
 * 保存した上限が既定と違うときに、欄の下に出す文。
 *
 * @param stage 工程。
 * @param saved 保存した上限。
 * @param defaults 既定の上限。
 * @returns 「既定から変更（既定は15分、5米ドル）」の形の文。既定のままなら undefined。
 */
export function stageLimitChangedText(
  stage: LimitedStage,
  saved: StageLimitValues,
  defaults: StageLimitValues,
): string | undefined {
  const [time, budget] = [stageTimeKey(stage), stageBudgetKey(stage)];
  return saved[time] === defaults[time] && saved[budget] === defaults[budget]
    ? undefined
    : `既定から変更（既定は${amountText("TimeMinutes", defaults[time])}、${amountText("BudgetUsd", defaults[budget])}）`;
}

/**
 * 工程の上限の欄の、保存を断られたときの文。欄の名前と、範囲と、その範囲にする理由を言う。
 *
 * サーバーは、数でない値と空の値には範囲を返さないので、範囲は、どの誤りでも、設定と一緒に読んだ値から書く。
 *
 * @param stage 欄の工程。
 * @param field 断られた項目。
 * @param outOfRange 範囲の外の数だったか。偽なら、空か、数でない文字である。
 * @param ranges 上限の範囲。
 */
export function stageLimitErrorText(
  stage: LimitedStage,
  field: StageLimitKey,
  outOfRange: boolean,
  ranges: LimitDefaults["ranges"],
): string {
  const kind: Kind =
    field === stageTimeKey(stage) ? "TimeMinutes" : "BudgetUsd";
  const name = `${LIMITED_STAGE_LABELS[stage]}の${kind === "TimeMinutes" ? "時間" : "金額"}`;
  const { min, max, integer } =
    kind === "TimeMinutes" ? ranges.timeMinutes : ranges.budgetUsd;
  const range = `${min} から ${max} の${integer ? "整数" : "数"}で入れてください`;
  const why = `${amountText(kind, max)}は1回の実行の上限の最大です。`;
  return outOfRange
    ? `${name}は ${range}。${why}0 にして工程を切ることはできません。`
    : `${name}は数ではありません。${range}。${why}`;
}

// 工程を始めるのに要る残り。サーバーの `shortageOf` と同じ順に足し、同じ丸めにする。
function neededOf(
  need: StageStartNeed,
  kind: Kind,
  limits: StageLimitValues,
): number {
  return (
    need.parts.reduce(
      (sum, { stage, most }) => sum + Math.min(limits[`${stage}${kind}`], most),
      0,
    ) + need.reserve
  );
}

// 1回の実行の上限の全部を使っても、始めるのに足りない種類。
function shortKinds(
  start: StageStart,
  limits: StageLimitValues,
  run: RunLimitValues,
): readonly {
  readonly kind: Kind;
  readonly run: number;
  readonly needed: number;
  readonly exclusive: boolean;
}[] {
  const kinds = [
    {
      kind: "TimeMinutes",
      run: run.timeLimitMinutes,
      need: start.timeMinutes,
    },
    { kind: "BudgetUsd", run: run.budgetUsd, need: start.budgetUsd },
  ] as const;
  return kinds.flatMap(({ kind, run: value, need }) => {
    const needed = neededOf(need, kind, limits);
    const short = need.exclusive ? value <= needed : value < needed;
    return short
      ? [{ kind, run: value, needed, exclusive: need.exclusive }]
      : [];
  });
}

// 始められない組を知らせる文。`name` は、始められないものの呼び名。
function cannotStartText(
  name: string,
  start: StageStart,
  limits: StageLimitValues,
  run: RunLimitValues,
): string | undefined {
  const short = shortKinds(start, limits, run);
  if (short.length === 0) return undefined;
  const others = start.budgetUsd.parts
    .filter((part) => part.stage !== start.stage)
    .map((part) => `${LIMITED_STAGE_LABELS[part.stage]}と`)
    .join("");
  const now = short.map((item) => amountText(item.kind, item.run)).join("と");
  const needed = short
    .map(
      (item) =>
        `${amountText(item.kind, item.needed)}${item.exclusive ? "より多く" : "以上"}`,
    )
    .join("と、");
  // 要件と設計は、上限の全部の分がなくても、狭めた額で始まる。要るのは、後の工程の分だけである。
  return `1回の実行の上限が${now}では、${name}を始められません。${others}後の工程の分を残すため、${needed}${short.at(-1)?.exclusive === true ? "必要です" : "が必要です"}。`;
}

/**
 * 1回の実行の上限の全部を使っても、その工程を始められない組を知らせる文。
 *
 * 保存は止めない。先に着く工程が使う分は数えないので、文が出なくても、始まるとは限らない。
 *
 * @param stage 工程。
 * @param limits 工程の上限。打ちかけの値でもよい。
 * @param run 1回の実行の上限。打ちかけの値でもよい。
 * @param starts 工程を始めるのに要る残りの材料。
 * @returns 文。始められる組と、始める条件を持たない工程では undefined。
 */
export function stageStartText(
  stage: LimitedStage,
  limits: StageLimitValues,
  run: RunLimitValues,
  starts: LimitDefaults["starts"],
): string | undefined {
  const start = starts.find((candidate) => candidate.stage === stage);
  return start === undefined
    ? undefined
    : cannotStartText(LIMITED_STAGE_LABELS[stage], start, limits, run);
}

// 要件と設計の両方を書く流れだけが、始められないときの文。
// この流れは、要件を始める前に、2つの予備を合わせて残す(サーバーの `limitsWhileWriting`)。片方も始められないときは、工程ごとの文が言うので、出さない。
function bothDocumentsText(
  limits: StageLimitValues,
  run: RunLimitValues,
  starts: LimitDefaults["starts"],
): string | undefined {
  const requirements = starts.find(({ stage }) => stage === "requirements");
  const design = starts.find(({ stage }) => stage === "design");
  if (
    requirements === undefined ||
    design === undefined ||
    [requirements, design].some(
      (start) => shortKinds(start, limits, run).length > 0,
    )
  ) {
    return undefined;
  }
  const withDesign = (kind: "budgetUsd" | "timeMinutes") => ({
    ...requirements[kind],
    reserve: requirements[kind].reserve + design[kind].reserve,
  });
  return cannotStartText(
    "要件と設計の両方を書く流れ",
    {
      ...requirements,
      budgetUsd: withDesign("budgetUsd"),
      timeMinutes: withDesign("timeMinutes"),
    },
    limits,
    run,
  );
}

/**
 * 1回の実行の上限の全部を使っても始められない、すべての工程の文。工程の並びの順にする。
 *
 * 要件と設計の両方を書く流れだけが始められないときは、その文を最後に足す。
 *
 * @param limits 工程の上限。打ちかけの値でもよい。
 * @param run 1回の実行の上限。打ちかけの値でもよい。
 * @param starts 工程を始めるのに要る残りの材料。
 */
export function stageStartTexts(
  limits: StageLimitValues,
  run: RunLimitValues,
  starts: LimitDefaults["starts"],
): readonly string[] {
  return [
    ...LIMITED_STAGES.map((stage) =>
      stageStartText(stage, limits, run, starts),
    ),
    bothDocumentsText(limits, run, starts),
  ].filter((text) => text !== undefined);
}

/**
 * 分けて読むレビューの全体が、1人の上限より小さいときの文。サーバーは、大きいほうを全体の上限として使う。
 *
 * @param limits 工程の上限。打ちかけの値でもよい。
 * @returns 文。全体が1人の上限以上なら undefined。
 */
export function reviewTotalText(limits: StageLimitValues): string | undefined {
  const raised = (["TimeMinutes", "BudgetUsd"] as const)
    .filter(
      (kind) =>
        limits[`prePrReviewTotal${kind}`] < limits[`prePrReview${kind}`],
    )
    .map((kind) => amountText(kind, limits[`prePrReview${kind}`]))
    .join("と");
  return raised === ""
    ? undefined
    : `1人の上限の${raised}より小さいので、全体の上限には${raised}を使います。`;
}

// 工程の上限の合計。レビューは、1人の分も全体の内側なので、大きいほうを1回だけ足す。
function totalOf(limits: StageLimitValues, kind: Kind): number {
  return LIMITED_STAGES.reduce((sum, stage) => {
    if (stage === "prePrReview") return sum;
    const limit = limits[`${stage}${kind}`];
    return (
      sum +
      (stage === "prePrReviewTotal"
        ? Math.max(limit, limits[`prePrReview${kind}`])
        : limit)
    );
  }, 0);
}

/**
 * 工程の上限の合計が、1回の実行の上限を超えていることを知らせる文。超えた種類だけを言う。
 *
 * すべての工程が上限まで使うことは少ないので、誤りではない。保存は止めない。
 *
 * @param limits 工程の上限。打ちかけの値でもよい。
 * @param run 1回の実行の上限。打ちかけの値でもよい。
 * @returns 文。どちらも超えていなければ undefined。
 */
export function stageTotalText(
  limits: StageLimitValues,
  run: RunLimitValues,
): string | undefined {
  const over = [
    { kind: "TimeMinutes", run: run.timeLimitMinutes },
    { kind: "BudgetUsd", run: run.budgetUsd },
  ] as const satisfies readonly { kind: Kind; run: number }[];
  const said = over
    .map(({ kind, run: value }) => ({
      total: amountText(kind, totalOf(limits, kind)),
      run: amountText(kind, value),
      exceeds: totalOf(limits, kind) > value,
    }))
    .filter(({ exceeds }) => exceeds);
  return said.length === 0
    ? undefined
    : `工程の上限の合計は${said.map(({ total }) => total).join("と")}で、1回の実行の上限の${said.map((item) => item.run).join("と")}を超えます。`;
}
