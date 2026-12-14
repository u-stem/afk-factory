import type { RunPhase } from "@/server/domain/run";
import {
  flowOf,
  type WorkItemFlow,
  type WorkItemKind,
} from "@/server/domain/work-item";

/**
 * 工程の部品。実行が通る工程の1つで、パターンはこれを並べて作る。
 *
 * `phases` は、部品が動く間の実行の段階(`RunPhase`)で、先頭が入るときの段階である。
 * 段階の一覧(`RUN_PHASES`)は、部品とは別に持つ。画面と記録が、段階で実行の位置を示すため。
 *
 * - `prepare`: 複製を最新にして、作業のフォルダと設定と拡張を整える
 * - `implement`: エージェントが、コミットを書く。初期設定の実行では、設定のファイルを書く
 * - `investigate`: エージェントが、コミットを書かずに調べる。何も push しない
 * - `review`: 読む道具だけで PR を読む。方式が動かす方式なら、動かしてよいかを判断し、動かして確かめる
 * - `verify`: ファクトリーが検証のコマンドを流す。通らなければ、エージェントに直させて流し直す(直しの段階を含む)
 * - `pre_pr_review`: PR を作る前に、検証した変更を、新しいセッションでレビューして記録する。設定が入っているときだけ働く。PR の段階の中で、PR の文を書かせる前に行う
 * - `publish`: ファクトリーが、PR の文を書かせ、push して、PR を作る
 * - `report`: 道具を渡さずに、結果の文を決まった形で書かせて残す
 *
 * 修正の実行と、入力待ちからの続きの実行は、この並びの一部だけを通る。パターンの並びは、新しく着手する実行のものである。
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

export type StagePart = keyof typeof STAGE_PARTS;

/**
 * 工程と工程の間の、人の確認。`after` の部品が終わった後で、人の確認を待つ。
 *
 * 今は、どのパターンも持たない。
 */
type Gate = { readonly after: StagePart };

type PatternDefinition = {
  /** 工程の部品を、通る順に並べたもの。 */
  readonly stages: readonly StagePart[];
  /** 人の確認を待つ位置。 */
  readonly gates: readonly Gate[];
};

/**
 * パターン。工程の部品の並びと、人の確認の位置を決める。
 *
 * 作業項目の種別が選ぶのは、パターンの既定である(`defaultPatternOf`)。種別とパターンは、別の概念である。
 * 種別はブランチの名前の区切りなど、変更の性質を表す。パターンは、実行が通る工程を表す。
 *
 * 今は、流れ(`WorkItemFlow`)ごとに1つだけ持つ。パターンを足したときは、ここに並びを足す。
 * 並びのない鍵を足せないので、並びを決めずにパターンを足すと、型の検査が断る。
 */
export const FLOW_PATTERNS = {
  implementation: {
    stages: ["prepare", "implement", "verify", "pre_pr_review", "publish"],
    gates: [],
  },
  setup: {
    stages: ["prepare", "implement", "verify", "publish"],
    gates: [],
  },
  investigation: {
    stages: ["prepare", "investigate", "report"],
    gates: [],
  },
  review: {
    stages: ["prepare", "review", "report"],
    gates: [],
  },
} as const satisfies Record<string, PatternDefinition>;

export type FlowPattern = keyof typeof FLOW_PATTERNS;

// 流れごとの、既定のパターン。流れを足したときは、ここに足さないと、型の検査が断る。
const DEFAULT_PATTERN_OF_FLOW = {
  implementation: "implementation",
  setup: "setup",
  investigation: "investigation",
  review: "review",
} as const satisfies Record<WorkItemFlow, FlowPattern>;

/**
 * 種別が、既定で使うパターンを答える。
 *
 * @param kind 作業項目の種別。
 */
export function defaultPatternOf(kind: WorkItemKind): FlowPattern {
  return DEFAULT_PATTERN_OF_FLOW[flowOf(kind)];
}

/**
 * 項目が使うパターンを答える。実行の工程を分ける所は、種別でなく、この答えを漏れなく分ける。
 *
 * 今は、種別の既定のパターンである。
 *
 * @param item 作業項目。
 */
export function patternOf(item: { readonly kind: WorkItemKind }): FlowPattern {
  return defaultPatternOf(item.kind);
}

/**
 * パターンが、工程の部品を持つかを答える。
 *
 * @param pattern パターン。
 * @param part 工程の部品。
 */
export function patternHasStage(
  pattern: FlowPattern,
  part: StagePart,
): boolean {
  return FLOW_PATTERNS[pattern].stages.some((stage) => stage === part);
}
