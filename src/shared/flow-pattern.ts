import type { RunPhase, WorkItemKind } from "@/shared/api-types";
import {
  GATE_DOCUMENT_NAMES,
  type GateDocument,
} from "@/shared/gate-document-text";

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

/**
 * パターンの門を、設計の後の1つにまとめるかを答える。
 *
 * サーバーの `combinesGates`(src/server/domain/flow-pattern.ts)と同じ答えである。
 *
 * @param pattern パターン。
 * @param chooser パターンを選んだもの。
 */
export function combinesGates(
  pattern: FlowPattern,
  chooser: "human" | "factory" | null,
): boolean {
  return chooser === "factory" && FLOW_PATTERN_GATES[pattern].length > 1;
}

// 実装の流れのパターンが、実行の後に続けて通る工程。実行は PR を出して終わるが、項目は、人の確認とマージ後の CI を待って完了になる。
const IMPLEMENTATION_AFTER_RUN = ["人の確認", "マージ後の CI"] as const;

/**
 * パターンごとの、実行が終わった後に通る工程の名前。
 *
 * 追加と編集のダイアログの流れの行が、実行の段階の後ろに並べる。実行の段階の並び(状況のタブ)には、入れない。実行は PR で終わるため。
 * 実装の流れのパターンだけが持つ。初期設定と調査とレビューは、実行の後に、見せる工程がない。
 */
export const FLOW_PATTERN_AFTER_RUN = {
  implementation: IMPLEMENTATION_AFTER_RUN,
  requirements_first: IMPLEMENTATION_AFTER_RUN,
  design_first: IMPLEMENTATION_AFTER_RUN,
  requirements_design_first: IMPLEMENTATION_AFTER_RUN,
  setup: [],
  investigation: [],
  review: [],
} as const satisfies Record<FlowPattern, readonly string[]>;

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

/**
 * パターンが書く文書(要件と設計)を、通る順に答える。
 *
 * サーバーの `documentsOf`(src/server/domain/flow-pattern.ts)と同じ答えである。
 *
 * @param pattern パターン。
 */
export function documentsOf(pattern: FlowPattern): readonly GateDocument[] {
  const stages: readonly StagePart[] = FLOW_PATTERN_STAGES[pattern];
  return stages.flatMap((stage) =>
    GATE_DOCUMENT_NAMES.filter((document) => document === stage),
  );
}

/**
 * 実装の前に、どの文書を書かせるかの選び。文書ごとに、書かせるか。
 *
 * 追加と編集のダイアログの「流れ」は、文書ごとのチェックボックスで、この選びを作る。
 * 選びとパターンは、パターンが書く文書(`documentsOf`)で結ぶ。対応の表は、別に持たない。
 * 文書が増えると、この型が変わり、選びを作る所の型が通らなくなる。
 */
export type DocumentChoice = Readonly<Record<GateDocument, boolean>>;

/**
 * パターンが書く文書を、選びの形で答える。
 *
 * @param pattern パターン。
 */
export function documentChoiceOf(pattern: FlowPattern): DocumentChoice {
  const documents = documentsOf(pattern);
  return {
    requirements: documents.includes("requirements"),
    design: documents.includes("design"),
  };
}

/**
 * 選びに当たるパターンを、種別が選べるパターンの中から答える。
 *
 * 選びが、パターンが書く文書と同じものを、当たるとする。
 * 選べるパターンのどれにも当たらなければ undefined。選べるパターンと選びが1対1で結べることは、テストが確かめる。
 *
 * @param kind 作業項目の種別。
 * @param choice 文書ごとの選び。
 */
export function patternForChoice(
  kind: WorkItemKind,
  choice: DocumentChoice,
): FlowPattern | undefined {
  return patternChoicesOf(kind).find((pattern) => {
    const wrote = documentChoiceOf(pattern);
    return GATE_DOCUMENT_NAMES.every(
      (document) => wrote[document] === choice[document],
    );
  });
}
