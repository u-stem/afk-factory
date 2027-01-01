import type {
  Run,
  RunPhase,
  RunResult,
  WorkItemKind,
} from "@/client/features/work-items/api/work-items-api";
import {
  FLOW_PATTERN_STAGES,
  type FlowPattern,
  patternOf,
  STAGE_PARTS,
  type StagePart,
} from "@/shared/flow-pattern";
import {
  isConfirmationWait,
  isRedoWait,
  isStopRun,
  PHASE_LABELS,
  phaseText,
} from "@/shared/run-labels";

// 検証で、作業が通らなかったことを表す失敗の種類。実装の段階を、受け入れられた作業として数えない(`stageProgress`)。
const REJECTED_KINDS: ReadonlySet<Run["failureKind"]> = new Set([
  "checks_failed",
  "missing_trailer",
  "conflict_unresolved",
]);

/**
 * 実行の段階の並びの1つ。`id` は、実行の段階(`RunPhase`)の名前で、直し(`fixing`)は検証の中の段階として扱う。
 *
 * 並びはデータで渡す。タスクのパターンから作る(`runStagesOf`)が、実行ごとの並びをサーバーから受け取る形に置き換えられるようにするため。
 */
export type RunStage = {
  readonly id: string;
  readonly label: string;
  /** この段階に数える、ほかの段階の名前。並びに持たない段階の実行を、この段階として示す。 */
  readonly alsoAt?: string;
};

// 段階の並びの中の段階の名前。直しは、検証の中の段階として扱う。
function stageIdOf(phase: RunPhase): Exclude<RunPhase, "fixing"> {
  return phase === "fixing" ? "verifying" : phase;
}

/**
 * 工程の部品の並びから、段階の並びを作る。
 *
 * 部品が動く間の段階のうち、先頭を並びの段階にする。
 * 同じ段階の部品が続けば、1つにまとめる(PR 前のレビューと PR)。まとめた部品の `alsoAt` も、1つにまとめる。先に持った値を残す。
 * 先頭と別の段階にも動く部品は、その段階を `alsoAt` に持つ(レビューの、動かして確かめる段階)。
 *
 * @param kind タスクの種別。段階の名前を決める。
 * @param parts 工程の部品の並び。
 */
export function stagesOfParts(
  kind: WorkItemKind,
  parts: readonly StagePart[],
): readonly RunStage[] {
  const stages: RunStage[] = [];
  for (const part of parts) {
    const [first, ...rest] = STAGE_PARTS[part].phases;
    const id = stageIdOf(first);
    const alsoAt = rest.map(stageIdOf).find((other) => other !== id);
    const previous = stages.at(-1);
    if (previous?.id === id) {
      if (previous.alsoAt === undefined && alsoAt !== undefined) {
        stages[stages.length - 1] = { ...previous, alsoAt };
      }
      continue;
    }
    stages.push({
      id,
      label: phaseText(id, 0, undefined, kind),
      ...(alsoAt === undefined ? {} : { alsoAt }),
    });
  }
  return stages;
}

// 種別とパターンの組ごとの、段階の並び。画面が描き直すたびに、同じ並びを返すため、作った並びを覚える。
const STAGES_OF = new Map<string, readonly RunStage[]>();

/**
 * タスクが通る、段階の並び。
 *
 * タスクのパターンの、工程の部品から作る(`src/shared/flow-pattern.ts`)。
 * 調査は、準備、調査、報告の3つ。レビューは、準備、レビュー、報告の3つ。
 * ほかは、準備、実装、検証、PR の4つ。要件から始めるパターン(`requirements_first`)は、準備の後に要件が、設計から始めるパターン(`design_first`)は、準備の後に設計が入る。
 * 両方を書くパターン(`requirements_design_first`)は、準備の後に、要件、設計の順で入る。
 * 同じ種別とパターンには、同じ並びを返す。
 *
 * @param kind タスクの種別。段階の名前を決める。
 * @param pattern タスクが使うパターン(`patternOf`)。
 */
export function runStagesOf(
  kind: WorkItemKind,
  pattern: FlowPattern,
): readonly RunStage[] {
  const key = `${kind}/${pattern}`;
  const known = STAGES_OF.get(key);
  if (known !== undefined) return known;
  const made = stagesOfParts(kind, FLOW_PATTERN_STAGES[pattern]);
  STAGES_OF.set(key, made);
  return made;
}

/**
 * 実行が通った、段階の並び。
 *
 * 実行が始めたときに決めたパターンで作る。タスクのパターンは、実行の間に選び直せるので、今のタスクのパターンでは作らない。
 * 実行がパターンを持たなければ(記録を足す前の実行)、種別の既定のパターンの並びになる。
 *
 * @param kind タスクの種別。
 * @param run 実行の、始めたときに決めたパターン。
 */
export function runStagesOfRun(
  kind: WorkItemKind,
  run: Pick<Run, "pattern">,
): readonly RunStage[] {
  return runStagesOf(kind, patternOf({ kind, pattern: run.pattern }));
}

/**
 * 段階の状態。`failed`、`paused`、`canceled` は、その結果の実行が止まった段階。
 * `confirming` は、人の判断を待って一時停止している実行が止まった段階(`isConfirmationWait`)。
 * `stopped` は、入力待ちの止まりで止まった実行が止まった段階(`isStopRun`)。結果の記録は失敗のままだが、失敗の印にはしない。
 * `ended` は、実行が検証で通らずに止まったときの実装の段階。作業は終わったが、受け入れられていない。成功の印にも、失敗の印にもしない。
 */
export type StageState =
  | "done"
  | "ended"
  | "current"
  | "paused"
  | "confirming"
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

// 実行が着いた段階の状態。結果ごとに、止まった段階の印を変える。
const STATE_AT = {
  running: "current",
  paused: "paused",
  succeeded: "done",
  failed: "failed",
  canceled: "canceled",
} as const satisfies Record<RunResult, StageState>;

// 実行が着いた段階の状態。回の見出しの結果(`runResultLabelOf`)と、食い違わないようにする。
function stateAt(run: Parameters<typeof stageProgress>[0]): StageState {
  if (isStopRun(run)) return "stopped";
  return isConfirmationWait(run) ? "confirming" : STATE_AT[run.result];
}

// 段階の状態を決めるときの、実行の見方。
// `here` は、着いた段階の状態(`stateAt`)。
// `redone` は、人が設計のやり直しを頼んで終えた実行で、設計まで終えたものとして、印を付ける(中止の印にしない)。
// `waiting` は、やり直しで足されたか、モックアップの直しを頼まれて、まだ始まっていない実行で、その段階は、まだの印にする(一時停止の印にしない)。
// `endedAt` は、検証で通らずに止まった実行の、終わった扱いにする実装の段階の位置。ないときは -1。
type StageRunView = {
  readonly result: RunResult;
  readonly here: StageState;
  readonly endedAt: number;
  readonly redone: boolean;
  readonly waiting: boolean;
};

function stateOf(index: number, at: number, run: StageRunView): StageState {
  const { result } = run;
  if (index === run.endedAt) return "ended";
  if (run.redone) return at === -1 || index > at ? "upcoming" : "done";
  if (run.waiting) return at === -1 || index >= at ? "upcoming" : "done";
  // 成功した実行は、最後に着いた段階までを終えている。並びにない段階で成功したときは、すべてを終えたとみなす。
  if (result === "succeeded")
    return at === -1 || index <= at ? "done" : "upcoming";
  if (at === -1 || index > at) return "upcoming";
  if (index < at) return "done";
  return run.here;
}

/**
 * 実行の進み具合を決める。一覧の行と詳細の見出しの上の文と、状況のタブの段階の並びに使う。
 *
 * 終えた段階は `done`、今の段階は `current`、まだの段階は `upcoming` にする。
 * 失敗、一時停止、中止した実行が止まった段階は、その結果の状態(`failed`、`paused`、`canceled`)にする。
 * 人の判断を待って一時停止している実行(`isConfirmationWait`)が止まった段階は、`confirming` にする。
 * 入力待ちの止まりで止まった実行(`isStopRun`)が止まった段階は、失敗でなく `stopped` にする。その先は、失敗と同じく、まだの印のままにする。
 * 人が要件か設計のやり直しを頼んで終えた実行は、その段階までを終えた(`done`)ことにする。中止の印は付けない。人が止めたのではなく、書き直しを頼んだため。
 * 要件か設計のやり直しで足され、まだ始まっていない実行(理由 `requirements_redo`、`design_redo`)と、モックアップの直しを頼んで、まだ始まっていない実行(理由 `mockup_redo`)は、その段階を、まだ(`upcoming`)にする。一時停止の印は付けない。
 * 検証で、作業が通らずに止まった実行(`checks_failed`、`missing_trailer`、`conflict_unresolved`)の実装の段階は、終えた印(`done`)にせず、`ended` にする。受け入れられていない作業を、成功として見せないため。
 * ほかの段階と、ほかの理由で止まった実行と、進行中、一時停止、中止の実行は、変えない。
 * 成功した実行は、最後に着いた段階までを終えている。PR を更新した実行は、最後の段階に着く。
 * 答えだけで終えた修正の実行(コミットを足さなかった実行)は、実装で終わる。検証と PR の段階は、通らないので、並びに出さない。
 * 例外は、頼まれていない衝突の解消を push した実行で、答えだけで終えても、最後の段階に着く。
 *
 * @param run 実行の段階、結果、失敗の種類、直しに入った回数、止まった入力待ちの止まりの行き先(`inputRequest`)。
 * @param fixLimit 直しの上限。ファクトリーの状態が読めていなければ undefined で、分母を出さない。
 * @param stages 段階の並び。実行のパターンから作る(`runStagesOf`)。
 * @returns 段階の並びと、示す段階の名前と位置、直しの回数。
 */
export function stageProgress(
  run: {
    readonly phase: RunPhase;
    readonly result: RunResult;
    readonly fixCount: number;
    readonly inputRequest: Run["inputRequest"];
    readonly failureKind?: Run["failureKind"] | undefined;
    readonly pauseReason?: Run["pauseReason"] | undefined;
    readonly requirementsRedone?: boolean | undefined;
    readonly designRedone?: boolean | undefined;
  },
  fixLimit: number | undefined,
  stages: readonly RunStage[],
): StageProgress {
  const id = stageIdOf(run.phase);
  const rejected =
    run.result === "failed" &&
    id === "verifying" &&
    run.failureKind !== undefined &&
    REJECTED_KINDS.has(run.failureKind);
  const view: StageRunView = {
    result: run.result,
    here: stateAt(run),
    endedAt: rejected
      ? stages.findIndex((stage) => stage.id === "implementing")
      : -1,
    redone:
      run.result === "canceled" &&
      (run.requirementsRedone === true || run.designRedone === true),
    waiting: run.result === "paused" && isRedoWait(run.pauseReason),
  };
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
      state: stateOf(index, at, view),
    })),
    label: stage?.label ?? PHASE_LABELS[id],
    position: stage === undefined ? undefined : `${shown + 1}/${passed.length}`,
    fixNote:
      run.phase === "fixing"
        ? phaseText(run.phase, run.fixCount, fixLimit)
        : undefined,
  };
}
