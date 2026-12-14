import type { RunPhase, WorkItemKind } from "@/shared/api-types";

/**
 * 工程の部品と、部品が動く間の実行の段階。画面の段階の並びが読む。
 *
 * サーバーの `STAGE_PARTS`(src/server/domain/flow-pattern.ts)と同じ値である。層の向きで import できないので、同じ値かを、テストで確かめる。
 * 部品ごとの意味は、サーバーの側に書いてある。
 */
export const STAGE_PARTS = {
  prepare: { phases: ["preparing"] },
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

type StagePart = keyof typeof STAGE_PARTS;

/**
 * パターンごとの、工程の部品の並び。
 *
 * サーバーの `FLOW_PATTERNS` の `stages`(src/server/domain/flow-pattern.ts)と同じ値である。
 * 人の確認の位置(`gates`)は、画面が読まないので、写さない。
 */
export const FLOW_PATTERN_STAGES = {
  implementation: [
    "prepare",
    "implement",
    "verify",
    "pre_pr_review",
    "publish",
  ],
  setup: ["prepare", "implement", "verify", "publish"],
  investigation: ["prepare", "investigate", "report"],
  review: ["prepare", "review", "report"],
} as const satisfies Record<string, readonly StagePart[]>;

type FlowPattern = keyof typeof FLOW_PATTERN_STAGES;

// 種別ごとの、既定のパターン。サーバーの `defaultPatternOf` と同じ答えである。
const DEFAULT_PATTERNS = {
  feature: "implementation",
  bug: "implementation",
  chore: "implementation",
  setup: "setup",
  investigation: "investigation",
  review: "review",
} as const satisfies Record<WorkItemKind, FlowPattern>;

/**
 * 種別が、既定で使うパターンを答える。
 *
 * サーバーの `defaultPatternOf`(src/server/domain/flow-pattern.ts)と同じ答えである。
 *
 * @param kind 作業項目の種別。
 */
export function defaultPatternOf(kind: WorkItemKind): FlowPattern {
  return DEFAULT_PATTERNS[kind];
}
