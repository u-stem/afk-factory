import type {
  RunPhase,
  RunResult,
  WorkItemKind,
} from "@/client/features/work-items/api/work-items-api";
import { PHASE_LABELS, phaseText } from "@/shared/run-labels";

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

// 初期設定の項目の実行の段階の並び(準備、案作り、検証、PR)。人の承認の一時停止は案作りの段階にいる間に起きる。
const SETUP_STAGES: readonly RunStage[] = [
  { id: "preparing", label: PHASE_LABELS.preparing },
  { id: "drafting", label: PHASE_LABELS.drafting },
  { id: "verifying", label: PHASE_LABELS.verifying },
  { id: "publishing", label: PHASE_LABELS.publishing },
];

/**
 * 作業項目の種別が使う、実行の段階の並び。
 *
 * 流れを種別で決めるのは初期設定だけで、ほかの種別は、準備、実装、検証、PR である。
 * 工程を選ぶ仕組み(Issue #39)ができたら、並びはサーバーから受け取る形に移す。
 *
 * @param kind 作業項目の種別。
 * @returns 段階の並び。
 */
export function stagesOf(kind: WorkItemKind): readonly RunStage[] {
  return kind === "setup" ? SETUP_STAGES : RUN_STAGES;
}

/** 段階の状態。`failed`、`paused`、`canceled` は、その結果の実行が止まった段階。 */
export type StageState =
  "done" | "current" | "paused" | "failed" | "canceled" | "upcoming";

/** 段階の並びの1つと、その状態。 */
export type StageView = RunStage & { readonly state: StageState };

/**
 * 実行の進み具合。段階の並びと、示す段階の名前と位置、直しの回数。
 *
 * - `label`: 示す段階の名前。進行中は今の段階、失敗、一時停止、中止は止まった段階、成功は最後の段階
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

// 終わっていない実行が今いる段階の状態。結果ごとに、止まった段階の印を変える。
const STATE_AT = {
  running: "current",
  paused: "paused",
  failed: "failed",
  canceled: "canceled",
} as const satisfies Record<Exclude<RunResult, "succeeded">, StageState>;

function stateOf(index: number, at: number, result: RunResult): StageState {
  if (result === "succeeded") return "done";
  if (at === -1 || index > at) return "upcoming";
  if (index < at) return "done";
  return STATE_AT[result];
}

/**
 * 実行の進み具合を決める。一覧の行と詳細の「状態」の値の下の文と、実行のタブの段階の並びに使う。
 *
 * 終えた段階は `done`、今の段階は `current`、まだの段階は `upcoming` にする。
 * 失敗、一時停止、中止した実行が止まった段階は、その結果の状態(`failed`、`paused`、`canceled`)にする。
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
