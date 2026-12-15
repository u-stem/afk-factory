import type { RunPhase, WorkItemKind } from "@/shared/api-types";

/**
 * 工程の部品と、部品が動く間の実行の段階。画面の段階の並びが読む。
 *
 * サーバーの `STAGE_PARTS`(src/server/domain/flow-pattern.ts)と同じ値である。層の向きで import できないので、同じ値かを、テストで確かめる。
 * 部品ごとの意味は、サーバーの側に書いてある。
 */
export const STAGE_PARTS = {
  prepare: { phases: ["preparing"] },
  requirements: { phases: ["defining_requirements"] },
  design: { phases: ["designing"] },
  implement: { phases: ["implementing"] },
  investigate: { phases: ["implementing"] },
  review: { phases: ["implementing", "verifying"] },
  verify: { phases: ["verifying", "fixing"] },
  pre_pr_review: { phases: ["publishing"] },
  publish: { phases: ["publishing"] },
  report: { phases: ["reporting"] },
} as const satisfies Record<
  string,
  { readonly phases: readonly [RunPhase, ...RunPhase[]] }
>;

/** 工程の部品の名前。 */
export type StagePart = keyof typeof STAGE_PARTS;

/**
 * パターンごとの、工程の部品の並び。
 *
 * サーバーの `FLOW_PATTERNS` の `stages`(src/server/domain/flow-pattern.ts)と同じ値である。
 */
export const FLOW_PATTERN_STAGES = {
  implementation: [
    "prepare",
    "implement",
    "verify",
    "pre_pr_review",
    "publish",
  ],
  requirements_first: [
    "prepare",
    "requirements",
    "implement",
    "verify",
    "pre_pr_review",
    "publish",
  ],
  design_first: [
    "prepare",
    "design",
    "implement",
    "verify",
    "pre_pr_review",
    "publish",
  ],
  requirements_design_first: [
    "prepare",
    "requirements",
    "design",
    "implement",
    "verify",
    "pre_pr_review",
    "publish",
  ],
  setup: ["prepare", "implement", "verify", "publish"],
  investigation: ["prepare", "investigate", "report"],
  review: ["prepare", "review", "report"],
} as const satisfies Record<string, readonly StagePart[]>;

/** パターンの名前。 */
export type FlowPattern = keyof typeof FLOW_PATTERN_STAGES;

/**
 * パターンごとの、人の確認を待つ門が付く工程の部品。部品を終えた後に、門がある。
 *
 * サーバーの `FLOW_PATTERNS` の `gates`(src/server/domain/flow-pattern.ts)の `after` と同じ値である。
 * パターンを足したときは、ここにも足さないと、型の検査が断る。
 */
export const FLOW_PATTERN_GATES = {
  implementation: [],
  requirements_first: ["requirements"],
  design_first: ["design"],
  requirements_design_first: ["requirements", "design"],
  setup: [],
  investigation: [],
  review: [],
} as const satisfies Record<FlowPattern, readonly StagePart[]>;

// 実装の流れの種別が選べるパターン。先頭が、既定である。
const IMPLEMENTATION_CHOICES = [
  "implementation",
  "requirements_first",
  "design_first",
  "requirements_design_first",
] as const;

// 種別ごとの、選べるパターン。先頭が、既定のパターンである。
// サーバーの `patternChoicesOf` と同じ答えである。
const PATTERN_CHOICES = {
  feature: IMPLEMENTATION_CHOICES,
  bug: IMPLEMENTATION_CHOICES,
  chore: IMPLEMENTATION_CHOICES,
  setup: ["setup"],
  investigation: ["investigation"],
  review: ["review"],
} as const satisfies Record<
  WorkItemKind,
  readonly [FlowPattern, ...FlowPattern[]]
>;

/**
 * 種別が、既定で使うパターンを答える。
 *
 * サーバーの `defaultPatternOf`(src/server/domain/flow-pattern.ts)と同じ答えである。
 *
 * @param kind 作業項目の種別。
 */
export function defaultPatternOf(kind: WorkItemKind): FlowPattern {
  return PATTERN_CHOICES[kind][0];
}

/**
 * 種別の項目が選べるパターンを、既定を先頭にして答える。
 *
 * サーバーの `patternChoicesOf`(src/server/domain/flow-pattern.ts)と同じ答えである。
 * 1つだけなら、選ぶ欄を出さない。
 *
 * @param kind 作業項目の種別。
 */
export function patternChoicesOf(kind: WorkItemKind): readonly FlowPattern[] {
  return PATTERN_CHOICES[kind];
}

/**
 * 値が `FlowPattern` かを答える。
 *
 * @param value 調べる文字列。コマンドの引数など、外から来た値。
 */
export function isFlowPattern(value: string): value is FlowPattern {
  return Object.hasOwn(FLOW_PATTERN_STAGES, value);
}

/**
 * 項目が使うパターンを答える。
 *
 * サーバーの `patternOf`(src/server/domain/flow-pattern.ts)と同じ答えである。
 *
 * @param item 作業項目の種別と、人が選んだパターン。選んでいなければ null。
 */
export function patternOf(item: {
  readonly kind: WorkItemKind;
  readonly pattern: FlowPattern | null;
}): FlowPattern {
  return item.pattern ?? defaultPatternOf(item.kind);
}
