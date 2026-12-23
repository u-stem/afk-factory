import { isOneOf } from "@/server/domain/is-one-of";
import type { PullRequestState } from "@/server/domain/pull-request-intake";

/**
 * PR の先頭のコミットのチェック(CI のジョブ)の結果の値。
 *
 * GitHub のチェックの実行(`CheckRun`)の状態と結論と、コミットステータス(`StatusContext`)の状態を、1つの並びにそろえたものである。
 * 値は GitHub の語を小文字にしたもので、知らない語は `unknown` にする。リポジトリのワークフローが決める文字列を、頼みに通さないため。
 *
 * - `queued`、`in_progress`、`pending`: まだ終わっていない
 * - `success`、`failure`、`cancelled`、`timed_out`、`skipped`、`neutral`、`action_required`、`stale`、`startup_failure`、`error`: 終わった
 * - `expected`: 必須だが、まだ報告されていないステータス。動いているとは数えない
 */
export const CHECK_OUTCOMES = [
  "queued",
  "in_progress",
  "pending",
  "success",
  "failure",
  "cancelled",
  "timed_out",
  "skipped",
  "neutral",
  "action_required",
  "stale",
  "startup_failure",
  "error",
  "expected",
  "unknown",
] as const;

export type CheckOutcome = (typeof CHECK_OUTCOMES)[number];

/**
 * 値が `CheckOutcome` かを答える。
 *
 * @param value 確かめる値。
 */
export function isCheckOutcome(value: unknown): value is CheckOutcome {
  return isOneOf(CHECK_OUTCOMES, value);
}

// まだ終わっていない結果。
const RUNNING_OUTCOMES: readonly CheckOutcome[] = [
  "queued",
  "in_progress",
  "pending",
];

// 失敗とみなす結果。人が直すか、確かめるべきものである。`action_required` は人の操作を待つので、失敗の側に数える。
// `cancelled` は、数えない。同じ実行の新しい push や、人の取り消しでも付く。失敗を知らせる文は、PR の変更が壊したように読ませるので、別に扱う。
const FAILED_OUTCOMES: readonly CheckOutcome[] = [
  "failure",
  "timed_out",
  "action_required",
  "startup_failure",
  "error",
];

/**
 * 結果が、まだ終わっていないものか。
 *
 * @param outcome チェックの結果。
 */
export function isRunningOutcome(outcome: CheckOutcome): boolean {
  return RUNNING_OUTCOMES.includes(outcome);
}

/**
 * 結果が、失敗とみなすものか。
 *
 * @param outcome チェックの結果。
 */
export function isFailedOutcome(outcome: CheckOutcome): boolean {
  return FAILED_OUTCOMES.includes(outcome);
}

/** チェックが指す、GitHub Actions のジョブ。 */
export type CheckJob = {
  /** ジョブの ID。REST の `actions/jobs/<ID>` に渡す。 */
  readonly id: number;
  /** ジョブが属する、ワークフローの実行の ID。分からなければ null。 */
  readonly runId: number | null;
  /** 秒の単位である。分からなければ null。 */
  readonly startedAt: Date | null;
  /** 秒の単位である。終わっていないか、分からなければ null。 */
  readonly completedAt: Date | null;
};

/** チェック1つ。名前は、リポジトリのワークフローが決めた文字列である。 */
export type CommitCheck = {
  readonly name: string;
  readonly outcome: CheckOutcome;
  /** GitHub Actions のジョブのときだけ持つ。レビューの準備の読み出し(`readHeadChecks`)だけが付ける。 */
  readonly job?: CheckJob;
  /** ジョブの情報を GitHub に断られ、どのジョブか分からないこと。GitHub Actions のジョブでないことと分ける。`job` とは、同時に持たない。 */
  readonly jobRefused?: true;
};

/**
 * PR の先頭のコミットのチェックの読み出し結果。
 *
 * `checks` は、読めた分だけを持つ。`omitted` は、件数の上限で読まなかった数。
 * `rollupPending` は、GitHub が数えたチェックの集まりの状態が、待ちであること。読まなかった分に、終わっていないものがあるかもしれないことを、伝える。
 */
export type HeadChecks = {
  readonly state: PullRequestState;
  /** チェックを読んだコミット。PR の先頭である。 */
  readonly headSha: string;
  readonly checks: readonly CommitCheck[];
  readonly omitted: number;
  readonly rollupPending: boolean;
};

/** コミットの CI の進み具合。`none` は、チェックが1つも報告されていないこと。 */
export type CiProgress = "none" | "running" | "finished";

/**
 * チェックの読み出しから、CI の進み具合を決める。
 *
 * 1つでも終わっていないチェックがあるか、集まりの状態が待ちなら `running`。
 * チェックが1つもなければ `none`。ほかは `finished`。
 *
 * @param read PR の先頭のコミットのチェックの読み出し結果。
 * @returns CI の進み具合。
 */
export function ciProgress(
  read: Pick<HeadChecks, "checks" | "omitted" | "rollupPending">,
): CiProgress {
  if (
    read.rollupPending ||
    read.checks.some((check) => isRunningOutcome(check.outcome))
  ) {
    return "running";
  }
  return read.checks.length === 0 && read.omitted === 0 ? "none" : "finished";
}

/**
 * レビューが、CI の終わりを待つ長さの上限(ミリ秒)。待ち始めた時刻から数える。
 * 長い CI も30分あれば終わる。過ぎても終わらないのは、止まっているか、必須のチェックが動かないかなので、待たずに始める。
 */
export const CI_WAIT_CAP_MS = 30 * 60 * 1000;

/**
 * 待っている間に、チェックを読み直す間隔(ミリ秒)。
 * 着手の確かめは15秒ごとに流れるので、そのたびに GitHub に問い合わせない。
 */
export const CI_RECHECK_MS = 60 * 1000;

/**
 * チェックが1つも報告されていないコミットを、レビューが待つ長さ(ミリ秒)。先頭のコミットを初めて見た時刻から数える。
 * GitHub は、push の数秒後にチェックを付ける。付く前に読むと、CI があるのに「チェックなし」と読める。
 * CI のないリポジトリは、この長さだけ、着手が遅れる。
 */
export const CI_REGISTER_GRACE_MS = 2 * 60 * 1000;
