import type { Run } from "@/client/features/work-items/api/work-items-api";
import {
  DESIGN_APPROVAL_STALE_MESSAGE,
  DESIGN_APPROVAL_WORKTREE_MISSING_MESSAGE,
} from "@/client/features/work-items/lib/design-review-text";
import { formatDateTime } from "@/shared/date-format";
import { DESIGN_APPROVAL_EFFECT } from "@/shared/design-text";

/** 設計の門の判断に使う、実行の項目。 */
type GateFields = Pick<
  Run,
  "result" | "pauseReason" | "resumeRequested" | "design"
>;

/** 設計の確認を待っている実行と、その設計。 */
export type DesignGate<T> = {
  readonly run: T;
  readonly design: NonNullable<Run["design"]>;
};

/**
 * 状況のタブの「設計の確認」の節に出す実行を決める。
 *
 * 一番新しい実行が、設計の門で止めた一時停止(`design_review`)で、設計を持ち、「再開」を求めていないときだけ。
 * 「この設計で進める」を押して再開を求めたら、節は消える。
 * 承認せずに押した「再開」は、サーバーが断って何も書かないので、節は消えない。
 *
 * @param runs 作業項目の実行。新しい順。
 * @returns 節に出す実行と設計。出さないときは undefined。
 */
export function designGateOf<T extends GateFields>(
  runs: readonly T[],
): DesignGate<T> | undefined {
  const [run] = runs;
  if (
    run === undefined ||
    run.result !== "paused" ||
    run.pauseReason !== "design_review" ||
    run.resumeRequested ||
    run.design === null
  ) {
    return undefined;
  }
  return { run, design: run.design };
}

/**
 * 設計の行に添える、人が承認した事実の文。
 *
 * @param design 実行の設計。
 * @param now 今の時刻(エポックからのミリ秒)。日付を、今日なら省いて書くのに使う。
 * @returns 承認の文(`12月15日 0:20 に承認`)。承認していなければ undefined。
 */
export function approvedTextOf(
  design: Pick<NonNullable<Run["design"]>, "approvedAt">,
  now: number,
): string | undefined {
  return design.approvedAt === null
    ? undefined
    : `${formatDateTime(new Date(design.approvedAt), new Date(now))} に承認`;
}

/**
 * 「この設計で進める」を断られた(409)後に、実行を読み直した結果から、エラーのトーストの文を決める。
 *
 * 設計の確認を待つ実行でなくなっていれば、ほかの画面か要求が承認して、もう進んでいる(または中止された)。読み直した画面が伝えるので、文を出さない。
 * 待つ設計の指紋が、見せた指紋と違えば、見せていない設計があるので、もう一度確かめるよう伝える。
 * 同じままなら、作業のフォルダがないことを伝える。
 *
 * @param shownDigest 画面が見せた設計の指紋。
 * @param reread 読み直した実行。新しい順。項目がなくなっていれば undefined。
 * @returns エラーのトーストの文。出さないときは undefined。
 */
export function designConflictMessage(
  shownDigest: string,
  reread: readonly GateFields[] | undefined,
): string | undefined {
  const gate = designGateOf(reread ?? []);
  if (gate === undefined) return undefined;
  return gate.design.digest === shownDigest
    ? DESIGN_APPROVAL_WORKTREE_MISSING_MESSAGE
    : DESIGN_APPROVAL_STALE_MESSAGE;
}

/**
 * 「この設計で進める」の近くに添える、承認の効き目の1行。
 *
 * 決まっていない点があるときだけ出す。承認が、設計の勧めを受け入れることになるため(実装の頼みにも、そう伝える)。
 *
 * @param design 実行の設計。
 * @returns 1行の文。決まっていない点がなければ undefined。
 */
export function approvalEffectOf(
  design: Pick<NonNullable<Run["design"]>, "openQuestions">,
): string | undefined {
  return design.openQuestions.length === 0 ? undefined : DESIGN_APPROVAL_EFFECT;
}
