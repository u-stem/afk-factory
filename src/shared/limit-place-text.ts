import type { Run } from "@/shared/api-types";
import type { GateDocument } from "@/shared/gate-document-text";

/**
 * 実行を止めた上限。API の実行の `limitStop` である。
 *
 * 欄を持たない古いサーバーの応答では undefined、上限で止まっていない実行と、記録する前に止まった実行では null である。
 */
type LimitStopView = Run["limitStop"] | undefined;

/** 上限で止まった実行のうち、変えられる場所を決めるのに使う欄。 */
export type LimitStoppedRun = Pick<Run, "failureKind" | "phase"> & {
  readonly limitStop?: LimitStopView;
};

/** 工程の上限を変えられる場所の文。 */
export const STAGE_LIMIT_PLACE_TEXT =
  "設定の「エージェント」の「工程ごとの上限」で変えられます";

/**
 * 1回の実行の上限を変えられる場所の文。
 *
 * 止まった実行の記録からは、プロダクトが上書きしていたかは分からないので、いつも、両方の場所を言う。
 */
export const RUN_LIMIT_PLACE_TEXT =
  "設定の「エージェント」の「1回の実行の上限」で変えられます。プロダクトが上書きしていれば、プロダクトの設定の「実行の上限」で変えられます";

/**
 * 失敗にしない工程が、上限で終わったか見送った理由から、その上限を変えられる場所の文を決める。
 *
 * 画面と `afkctl show` だけが使う。PR に載せる文には足さない。
 *
 * @param reason 理由の値。上限のほかの理由も渡してよい。
 * @returns 場所の文。上限の理由でなければ undefined。
 */
export function limitPlaceText(
  reason: string | null | undefined,
): string | undefined {
  switch (reason) {
    case "budget_cap":
    case "time_cap":
      return STAGE_LIMIT_PLACE_TEXT;
    case "run_budget":
    case "run_time":
    case "run_limit":
    case "budget_short":
    case "time_short":
      return RUN_LIMIT_PLACE_TEXT;
    default:
      return undefined;
  }
}

/**
 * 上限で失敗した実行の、その上限を変えられる場所の文を決める。
 *
 * 要件か設計の段階で止まり、どの上限かの記録がない実行は、工程の上限か、1回の実行の上限かが分からないので、場所を言わない。
 *
 * @param run 失敗の種類と、止まった段階と、止めた上限。
 * @param document 止まった段階が書く文書。要件と設計のほかの段階なら undefined。
 * @returns 場所の文。上限の失敗でなければ undefined。
 */
export function failureLimitPlaceText(
  run: LimitStoppedRun,
  document: GateDocument | undefined,
): string | undefined {
  if (
    run.failureKind !== "budget_exceeded" &&
    run.failureKind !== "time_exceeded"
  ) {
    return undefined;
  }
  if (document === undefined) return RUN_LIMIT_PLACE_TEXT;
  if (run.limitStop == null) return undefined;
  return run.limitStop.owner === "stage"
    ? STAGE_LIMIT_PLACE_TEXT
    : RUN_LIMIT_PLACE_TEXT;
}
