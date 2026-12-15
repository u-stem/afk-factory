import type { WorkItemKind } from "@/client/features/work-items/api/work-items-api";
import { stagesOfParts } from "@/client/features/work-items/lib/run-stages";
import {
  FLOW_PATTERN_AFTER_RUN,
  FLOW_PATTERN_GATES,
  FLOW_PATTERN_STAGES,
  type FlowPattern,
  type StagePart,
} from "@/shared/flow-pattern";

/** 門の、画面での名前。門は、人が確かめるまで、次の工程に進まない所である。 */
const GATE_LABEL = "人の承認";

/**
 * パターンの流れの1つ。
 *
 * - `stage`: 実行の段階。状況のタブの段階の並びと同じもの
 * - `gate`: 人が確かめるまで、次の段階に進まない門
 * - `after`: 実行が PR を出して終わった後に、項目が通る工程
 */
export type FlowStep = {
  /** 流れの中で重ならない名前。描くときの鍵に使う。 */
  readonly id: string;
  readonly label: string;
  readonly kind: "stage" | "gate" | "after";
};

/**
 * パターンの流れを、段階と門の並びで答える。
 *
 * 段階は、状況のタブの段階の並び(`runStagesOf`)と同じものを、同じ名前で並べる。
 * PR 前のレビューのように、並びの段階にまとめられる部品は、別の段階に数えない。
 * 門は、門が付く部品の段階の、すぐ後ろに並べる。まとめた段階の途中の部品に付く門は、その段階の後ろになる。
 * 実行の段階の後ろに、実行が終わった後に通る工程(人の確認とマージ後の CI)を並べる。項目が完了になる所まで、見せるため。
 * 並びも、門の位置も、後ろの工程も、パターンのデータから作る。パターンごとの分岐は持たない。
 *
 * @param kind 作業項目の種別。段階の名前を決める。
 * @param pattern 流れを見せるパターン。
 */
export function flowStepsOf(
  kind: WorkItemKind,
  pattern: FlowPattern,
): readonly FlowStep[] {
  const parts: readonly StagePart[] = FLOW_PATTERN_STAGES[pattern];
  const gated: readonly StagePart[] = FLOW_PATTERN_GATES[pattern];
  // 門が付く部品を含む段階の位置。先頭から部品までで作った並びの最後が、その段階である。
  const gatedAt = new Set(
    gated.map(
      (part) =>
        stagesOfParts(kind, parts.slice(0, parts.indexOf(part) + 1)).length - 1,
    ),
  );
  const inRun = stagesOfParts(kind, parts).flatMap(
    (stage, index): FlowStep[] => {
      const step: FlowStep = {
        id: stage.id,
        label: stage.label,
        kind: "stage",
      };
      return gatedAt.has(index)
        ? [step, { id: `${stage.id}-gate`, label: GATE_LABEL, kind: "gate" }]
        : [step];
    },
  );
  const afterRun = FLOW_PATTERN_AFTER_RUN[pattern].map(
    (label, index): FlowStep => ({
      id: `after-${index}`,
      label,
      kind: "after",
    }),
  );
  return [...inRun, ...afterRun];
}

/**
 * 流れを、読み上げる1つの文字列にする。名前を「、」でつなぐ。
 *
 * @param steps 流れ(`flowStepsOf`)。
 */
export function flowTextOf(steps: readonly FlowStep[]): string {
  return steps.map((step) => step.label).join("、");
}
