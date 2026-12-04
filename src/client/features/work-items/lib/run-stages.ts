import type {
  RunPhase,
  RunResult,
} from "@/client/features/work-items/api/work-items-api";
import {
  PHASE_LABELS,
  phaseText,
} from "@/client/features/work-items/lib/run-labels";

/**
 * 実行の段階の並びの1つ。`id` は、実行の段階(`RunPhase`)の名前で、直し(`fixing`)は検証の中の段階として扱う。
 *
 * 並びはデータで渡す。今は固定の4つ(`RUN_STAGES`)だが、実行ごとの並びをサーバーから受け取る形に置き換えられるようにするため。
 */
export type RunStage = { readonly id: string; readonly label: string };

// 今の実行の段階の並び(準備、実装、検証、PR)。
const RUN_STAGES: readonly RunStage[] = [
  { id: "preparing", label: PHASE_LABELS.preparing },
  { id: "implementing", label: PHASE_LABELS.implementing },
  { id: "verifying", label: PHASE_LABELS.verifying },
  { id: "publishing", label: PHASE_LABELS.publishing },
];

/** 段階の状態。`failed` は、失敗した実行が止まった段階。 */
export type StageState = "done" | "current" | "failed" | "upcoming";

/** 段階の並びの1つと、その状態。 */
export type StageView = RunStage & { readonly state: StageState };

/**
 * 実行の進み具合。段階の並びと、示す段階の名前と位置、直しの回数。
 *
 * - `label`: 示す段階の名前。進行中は今の段階、失敗は止まった段階、成功は最後の段階
 * - `position`: 示す段階の位置(`3/4`)。段階が並びにないときは undefined
 * - `fixNote`: 直しの段階にいるときの、何回目かと上限(`直し 1/2`)。ほかは undefined
 */
export type StageProgress = {
  readonly stages: readonly StageView[];
  readonly label: string;
  readonly position: string | undefined;
  readonly fixNote: string | undefined;
};

// 段階の並びの中の段階の名前。直しは、検証の中の段階として扱う。
function stageIdOf(phase: RunPhase): Exclude<RunPhase, "fixing"> {
  return phase === "fixing" ? "verifying" : phase;
}

function stateOf(index: number, at: number, result: RunResult): StageState {
  if (result === "succeeded") return "done";
  if (at === -1 || index > at) return "upcoming";
  if (index < at) return "done";
  return result === "failed" ? "failed" : "current";
}

/**
 * 実行の進み具合を決める。詳細の属性の「段階」と、実行のタブの段階の並びに使う。
 *
 * 終えた段階は `done`、今の段階は `current`、失敗した実行が止まった段階は `failed`、まだの段階は `upcoming` にする。
 * 成功した実行は、すべての段階を終えている。
 *
 * @param run 実行の段階、結果、直しに入った回数。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined で、分母を出さない。
 * @param stages 段階の並び。省くと今の4つ(`RUN_STAGES`)。
 * @returns 段階の並びと、示す段階の名前と位置、直しの回数。
 */
export function stageProgress(
  run: {
    readonly phase: RunPhase;
    readonly result: RunResult;
    readonly fixCount: number;
  },
  fixLimit: number | undefined,
  stages: readonly RunStage[] = RUN_STAGES,
): StageProgress {
  const id = stageIdOf(run.phase);
  const at = stages.findIndex((stage) => stage.id === id);
  const shown = run.result === "succeeded" ? stages.length - 1 : at;
  const stage = stages[shown];
  return {
    stages: stages.map((item, index) => ({
      ...item,
      state: stateOf(index, at, run.result),
    })),
    label: stage?.label ?? PHASE_LABELS[id],
    position: stage === undefined ? undefined : `${shown + 1}/${stages.length}`,
    fixNote:
      run.phase === "fixing"
        ? phaseText(run.phase, run.fixCount, fixLimit)
        : undefined,
  };
}
