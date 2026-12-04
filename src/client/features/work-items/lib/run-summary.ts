import type {
  RunPhase,
  RunResult,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import { formatMinutes, formatUsd } from "@/client/lib/duration";

const MINUTE_MS = 60_000;

/** 詳細の画面の段階の並びに出す段階。直し(`fixing`)は、検証の中の段階として扱う。 */
export type RunStep = "preparing" | "implementing" | "verifying" | "publishing";

/** 段階の並びの順。 */
export const RUN_STEPS = [
  "preparing",
  "implementing",
  "verifying",
  "publishing",
] as const satisfies readonly RunStep[];

/**
 * 実行の上限。ファクトリーの今の設定の値で、過去の実行にも同じ値を当てる。
 *
 * - `fixLimit`: 直しの回数の上限
 * - `timeLimitMinutes`: 時間の上限(分)
 * - `budgetUsd`: 金額の上限(米ドル)
 */
export type RunLimits = {
  readonly fixLimit: number;
  readonly timeLimitMinutes: number;
  readonly budgetUsd: number;
};

/**
 * 段階の並びの中で、今どこか。fixing は verifying として扱う。
 *
 * @param phase 実行の今の段階。
 * @returns 段階の並びの中の段階。
 */
export function currentStep(phase: RunPhase): RunStep {
  return phase === "fixing" ? "verifying" : phase;
}

/**
 * 終えた段階か。成功した実行はすべて終えている。
 *
 * 失敗した実行は、止まった段階を `current` にし、それより前を `done` にする。
 *
 * @param step 調べる段階。
 * @param run 実行の段階と結果。
 * @returns 終えた段階なら `done`、今の段階(失敗した実行では止まった段階)なら `current`、まだなら `upcoming`。
 */
export function stepState(
  step: RunStep,
  run: { readonly phase: RunPhase; readonly result: RunResult },
): "done" | "current" | "upcoming" {
  if (run.result === "succeeded") return "done";
  const at = RUN_STEPS.indexOf(currentStep(run.phase));
  const index = RUN_STEPS.indexOf(step);
  if (index < at) return "done";
  return index === at ? "current" : "upcoming";
}

/**
 * 経った時間。進行中は now - startedAt、終わった実行は activeMs。
 *
 * @param run 実行の結果、始めた時刻(ISO 8601)、動いていた時間(ミリ秒)。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @returns 経った時間(ミリ秒)。
 */
export function elapsedMs(
  run: {
    readonly result: RunResult;
    readonly startedAt: string;
    readonly activeMs: number;
  },
  now: number,
): number {
  return run.result === "running"
    ? now - Date.parse(run.startedAt)
    : run.activeMs;
}

/**
 * 詳細の属性に出す、今の実行を選ぶ。
 *
 * 待機中に戻した項目(やり直した項目)は、前の実行を今の実行として出さない。前の実行は履歴に残る。
 *
 * @param status 作業項目の状態。
 * @param runs 作業項目の実行。新しい順。
 * @returns 一番新しい実行。待機中か、実行がなければ undefined。
 */
export function currentRunOf<R>(
  status: WorkItemStatus,
  runs: readonly R[],
): R | undefined {
  return status === "todo" ? undefined : runs[0];
}

/**
 * 「実行の履歴」の節を出すか。実行が2件以上か、終わった実行が1件以上あれば出す。
 *
 * 1回目の実行が進んでいる間は、今の実行の属性と同じことしか並ばないので出さない。
 *
 * @param runs 作業項目の実行。
 */
export function showsRunHistory(
  runs: readonly { readonly result: RunResult }[],
): boolean {
  return runs.length >= 2 || runs.some((run) => run.result !== "running");
}

/**
 * 経った時間を、上限と並べて書く(`12 分 / 1 時間`)。
 *
 * 上限も経った時間と同じ書き方にする。両側の単位をそろえ、比べやすくするため。
 *
 * @param ms 経った時間(ミリ秒)。
 * @param limitMinutes 時間の上限(分)。ファクトリーの状態が読めていなければ undefined で、上限を省く。
 * @returns 書いた文字列。
 */
export function timeText(ms: number, limitMinutes: number | undefined): string {
  const elapsed = formatMinutes(ms);
  return limitMinutes === undefined
    ? elapsed
    : `${elapsed} / ${formatMinutes(limitMinutes * MINUTE_MS)}`;
}

/**
 * 金額を、上限と並べて書く(`$1.23 / $10.00`)。
 *
 * @param usd 使った金額(米ドル)。
 * @param budgetUsd 金額の上限(米ドル)。ファクトリーの状態が読めていなければ undefined で、上限を省く。
 * @returns 書いた文字列。
 */
export function costText(usd: number, budgetUsd: number | undefined): string {
  const cost = formatUsd(usd);
  return budgetUsd === undefined ? cost : `${cost} / ${formatUsd(budgetUsd)}`;
}
