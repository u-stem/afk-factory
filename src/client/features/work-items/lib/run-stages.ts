import type {
  Run,
  RunPhase,
  RunResult,
  WorkItemKind,
} from "@/client/features/work-items/api/work-items-api";
import { isStopRun, PHASE_LABELS, phaseText } from "@/shared/run-labels";

/**
 * 実行の段階の並びの1つ。`id` は、実行の段階(`RunPhase`)の名前で、直し(`fixing`)は検証の中の段階として扱う。
 *
 * 並びはデータで渡す。今は固定の4つ(`RUN_STAGES`)だが、実行ごとの並びをサーバーから受け取る形に置き換えられるようにするため。
 */
export type RunStage = {
  readonly id: string;
  readonly label: string;
  /** この段階に数える、ほかの段階の名前。並びに持たない段階の実行を、この段階として示す。 */
  readonly alsoAt?: string;
};

// 今の実行の段階の並び(準備、実装、検証、PR)。
const RUN_STAGES: readonly RunStage[] = [
  { id: "preparing", label: PHASE_LABELS.preparing },
  { id: "implementing", label: PHASE_LABELS.implementing },
  { id: "verifying", label: PHASE_LABELS.verifying },
  { id: "publishing", label: PHASE_LABELS.publishing },
];

// 調査の流れの段階の並び(準備、調査、報告)。実装の段階を「調査」と呼び、検証と PR は通らない。
const INVESTIGATION_STAGES: readonly RunStage[] = [
  {
    id: "preparing",
    label: phaseText("preparing", 0, undefined, "investigation"),
  },
  {
    id: "implementing",
    label: phaseText("implementing", 0, undefined, "investigation"),
  },
  {
    id: "reporting",
    label: phaseText("reporting", 0, undefined, "investigation"),
  },
];

// レビューの流れの段階の並び(準備、レビュー、報告)。読む段階(実装)と、動かして確かめる段階(検証)は、どちらも「レビュー」に数える。
const REVIEW_STAGES: readonly RunStage[] = [
  { id: "preparing", label: phaseText("preparing", 0, undefined, "review") },
  {
    id: "implementing",
    label: phaseText("implementing", 0, undefined, "review"),
    alsoAt: "verifying",
  },
  { id: "reporting", label: phaseText("reporting", 0, undefined, "review") },
];

/**
 * 項目の種別が通る、段階の並び。
 *
 * 調査は、準備、調査、報告の3つ。レビューは、準備、レビュー、報告の3つ。ほかは、準備、実装、検証、PR の4つ。
 *
 * @param kind 作業項目の種別。
 */
export function runStagesOf(kind: WorkItemKind): readonly RunStage[] {
  switch (kind) {
    case "investigation":
      return INVESTIGATION_STAGES;
    case "review":
      return REVIEW_STAGES;
    case "feature":
    case "bug":
    case "chore":
    case "setup":
      return RUN_STAGES;
  }
}

/**
 * 段階の状態。`failed`、`paused`、`canceled` は、その結果の実行が止まった段階。
 * `stopped` は、入力待ちの止まりで止まった実行が止まった段階(`isStopRun`)。結果の記録は失敗のままだが、失敗の印にはしない。
 */
export type StageState =
  | "done"
  | "current"
  | "paused"
  | "failed"
  | "stopped"
  | "canceled"
  | "upcoming";

/** 段階の並びの1つと、その状態。 */
export type StageView = RunStage & { readonly state: StageState };

/**
 * 実行の進み具合。段階の並びと、示す段階の名前と位置、直しの回数。
 *
 * - `label`: 示す段階の名前。進行中は今の段階、失敗、止まり、一時停止、中止は止まった段階、成功は最後の段階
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

function stateOf(
  index: number,
  at: number,
  result: RunResult,
  stopped: boolean,
): StageState {
  // 成功した実行は、最後に着いた段階までを終えている。並びにない段階で成功したときは、すべてを終えたとみなす。
  if (result === "succeeded")
    return at === -1 || index <= at ? "done" : "upcoming";
  if (at === -1 || index > at) return "upcoming";
  if (index < at) return "done";
  return result === "failed" && stopped ? "stopped" : STATE_AT[result];
}

/**
 * 実行の進み具合を決める。一覧の行と詳細の「状態」の値の下の文と、状況のタブの段階の並びに使う。
 *
 * 終えた段階は `done`、今の段階は `current`、まだの段階は `upcoming` にする。
 * 失敗、一時停止、中止した実行が止まった段階は、その結果の状態(`failed`、`paused`、`canceled`)にする。
 * 入力待ちの止まりで止まった実行(`isStopRun`)が止まった段階は、失敗でなく `stopped` にする。その先は、失敗と同じく、まだの印のままにする。
 * 成功した実行は、最後に着いた段階までを終えている。PR を更新した実行は、最後の段階に着く。
 * 答えだけで終えた修正の実行(コミットを足さなかった実行)は、検証で終わる。PR の段階は、通らないので、並びに出さない。
 *
 * @param run 実行の段階、結果、直しに入った回数、回、止まった入力待ちの止まりの行き先(`inputRequest`)。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined で、分母を出さない。
 * @param stages 段階の並び。省くと今の4つ(`RUN_STAGES`)。
 * @param acceptedAttempt 人が変更不要で完了にした止まりの、実行の回(`acceptedStopAttemptOf`)。省くと、なし。
 * @returns 段階の並びと、示す段階の名前と位置、直しの回数。
 */
export function stageProgress(
  run: {
    readonly phase: RunPhase;
    readonly result: RunResult;
    readonly fixCount: number;
    readonly attempt: number;
    readonly inputRequest: Run["inputRequest"];
  },
  fixLimit: number | undefined,
  stages: readonly RunStage[] = RUN_STAGES,
  acceptedAttempt?: number,
): StageProgress {
  const id = stageIdOf(run.phase);
  const stopped = isStopRun(run, acceptedAttempt);
  const at = stages.findIndex(
    (stage) => stage.id === id || stage.alsoAt === id,
  );
  // PR の段階の前で成功した実行は、PR の段階を通っていない。まだの印を残さず、並びから外す。
  const publishing = stages.findIndex((stage) => stage.id === "publishing");
  const passed =
    run.result === "succeeded" && at !== -1 && at < publishing
      ? stages.slice(0, at + 1)
      : stages;
  const shown =
    run.result === "succeeded" && at === -1 ? stages.length - 1 : at;
  const stage = stages[shown];
  return {
    stages: passed.map((item, index) => ({
      ...item,
      state: stateOf(index, at, run.result, stopped),
    })),
    label: stage?.label ?? PHASE_LABELS[id],
    position: stage === undefined ? undefined : `${shown + 1}/${passed.length}`,
    fixNote:
      run.phase === "fixing"
        ? phaseText(run.phase, run.fixCount, fixLimit)
        : undefined,
  };
}
