import type { CommentIntakeState } from "@/server/domain/comment-intake";
import {
  type HeadChecks,
  isFailedOutcome,
} from "@/server/domain/commit-checks";
import { isOneOf } from "@/server/domain/is-one-of";
import { isSetupKind, type WorkItemKind } from "@/server/domain/work-item";

/**
 * 確認待ちの PR の、CI の失敗1つ(PR を作った実行と、先頭のコミットの組)の状態。
 *
 * - `detected`: 失敗を見つけた。始める前か、待っているか、始めずに人に知らせている
 * - `rerun`: 失敗したジョブの流し直しを頼み、結果を待っている
 * - `fixing`: 修正の依頼を並べたか、その実行が動いている
 * - `pushed`: 修正を push した
 * - `recovered`: 同じ先頭の CI が、通った
 * - `gave_up`: 自動では直さず、人に渡した
 * - `superseded`: 終わる前に、PR の先頭が替わった
 */
export const CI_REPAIR_STATES = [
  "detected",
  "rerun",
  "fixing",
  "pushed",
  "recovered",
  "gave_up",
  "superseded",
] as const;

export type CiRepairState = (typeof CI_REPAIR_STATES)[number];

/**
 * 値が `CiRepairState` かを答える。
 *
 * @param value 確かめる値。
 */
export function isCiRepairState(value: unknown): value is CiRepairState {
  return isOneOf(CI_REPAIR_STATES, value);
}

/**
 * CI の失敗の原因。
 *
 * - `pull_request`: PR の変更
 * - `base_combination`: 取り込み先のブランチの、新しい変更との組み合わせ
 * - `unrelated`: PR に関わらない(取得の失敗、一時的な失敗)
 * - `undecided`: 決められない
 */
export const CI_FAILURE_CAUSES = [
  "pull_request",
  "base_combination",
  "unrelated",
  "undecided",
] as const;

export type CiFailureCause = (typeof CI_FAILURE_CAUSES)[number];

/**
 * 値が `CiFailureCause` かを答える。
 *
 * @param value 確かめる値。
 */
export function isCiFailureCause(value: unknown): value is CiFailureCause {
  return isOneOf(CI_FAILURE_CAUSES, value);
}

/**
 * 直し始めない理由のうち、人が動くもの。並びは、言う順である。
 *
 * - `setup_item`: 初期設定の項目である
 * - `auto_run_off`: 自動進行が切れている
 * - `base_not_default`: PR の取り込み先が、既定のブランチだと確かめられない
 * - `head_unverified`: PR の先頭が、ファクトリーが最後に push したコミットだと確かめられない
 * - `review_state_unsafe`: PR が承認済みか、自動マージが設定されているか、どちらかを読めない
 * - `limit_reached`: 人の依頼を挟まない修正が、上限まで続いている
 * - `findings_not_fixed`: この先頭のレビューの指摘が、修正に渡らないか、渡っても push されていない
 * - `review_unsent`: 人が送るか捨てるかを決めるレビュー(下書き、未送信のもの)が、GitHub に残っている
 * - `conflict_needs_person`: PR の衝突が、人が動かないと解消されない
 * - `state_unreadable`: 確かめるための記録を読めない
 * - `not_logged_in`: エージェントが使えない(ログインが要る)
 */
const PERSON_HOLDS = [
  "setup_item",
  "auto_run_off",
  "base_not_default",
  "head_unverified",
  "review_state_unsafe",
  "limit_reached",
  "findings_not_fixed",
  "review_unsent",
  "conflict_needs_person",
  "state_unreadable",
  "not_logged_in",
] as const;

/**
 * 直し始めない理由のうち、待てばファクトリーが進めるもの。並びは、言う順である。
 *
 * - `review_pending`: ファクトリーが、PR のレビューか、その指摘の扱いを決めるのを待っている
 * - `request_queued`: 修正依頼が並んでいる
 * - `conflicting`: PR が、取り込み先のブランチと衝突していて、ファクトリーが解消を進める
 * - `usage_limited`、`usage_threshold`: 利用の上限に達しているか、使用率が新しく着手しない値以上である
 * - `held`、`update_pending`: 更新の準備のために、新しい作業を始めない
 */
const FACTORY_HOLDS = [
  "review_pending",
  "request_queued",
  "conflicting",
  "usage_limited",
  "usage_threshold",
  "held",
  "update_pending",
] as const;

/**
 * 自動では直さないと決めた理由。
 *
 * - `materials_unreadable`: 原因を分けるためのログか差分を、読めなかった
 * - `cause_undecided`: 原因を決められなかった
 * - `diagnosis_failed`: 原因を分けるエージェントが、答えを出せなかった
 * - `repair_unsupported`: 原因は分かったが、ファクトリーが自分で直す動きを持たない
 * - `rerun_failed`: PR に関わらない失敗を1回流し直したが、また落ちた
 * - `rerun_refused`: 流し直しを、GitHub に断られたか、頼めなかった
 * - `rerun_missing`: 流し直しを頼んだが、新しい試行が始まったことを確かめられない
 * - `rerun_unavailable`: 流し直すジョブか、それが属するワークフローの実行を、確かめられない
 */
const GIVE_UPS = [
  "materials_unreadable",
  "cause_undecided",
  "diagnosis_failed",
  "repair_unsupported",
  "rerun_failed",
  "rerun_refused",
  "rerun_missing",
  "rerun_unavailable",
] as const;

/** 直し始めない理由と、直さないと決めた理由。 */
export const CI_REPAIR_REASONS = [
  ...PERSON_HOLDS,
  ...FACTORY_HOLDS,
  ...GIVE_UPS,
] as const;

export type CiRepairReason = (typeof CI_REPAIR_REASONS)[number];

/** 直し始めない理由。 */
export type CiRepairHold =
  (typeof PERSON_HOLDS)[number] | (typeof FACTORY_HOLDS)[number];

/** 自動では直さないと決めた理由。 */
export type CiRepairGiveUp = (typeof GIVE_UPS)[number];

/**
 * 値が `CiRepairReason` かを答える。
 *
 * @param value 確かめる値。
 */
export function isCiRepairReason(value: unknown): value is CiRepairReason {
  return isOneOf(CI_REPAIR_REASONS, value);
}

// まだ片づいていない状態。
const OPEN_STATES: readonly CiRepairState[] = [
  "detected",
  "rerun",
  "fixing",
  "gave_up",
];

/**
 * CI の失敗が、まだ片づいていないかを答える。
 *
 * @param state 失敗の状態。
 */
export function isOpenCiRepair(state: CiRepairState): boolean {
  return OPEN_STATES.includes(state);
}

/**
 * まだ片づいていない CI の失敗について、次に動く側を決める。
 *
 * 理由を書く前の失敗と、流し直しか修正の途中の失敗は、ファクトリーが進める。
 * 人に渡した失敗も、CI が動いている間は、ファクトリーが進める。通れば扱いを終え、また落ちれば原因を分け直すため。
 *
 * @param repair 片づいていない失敗の、状態と理由。`ciRunning` は、その先頭の CI が動いているか。省けば、動いていないとする。
 */
export function ciRepairActor(repair: {
  readonly state: CiRepairState;
  readonly reason: CiRepairReason | null;
  readonly ciRunning?: boolean;
}): "person" | "factory" {
  if (repair.state === "gave_up") {
    return repair.ciRunning === true ? "factory" : "person";
  }
  return repair.state === "detected" && isOneOf(PERSON_HOLDS, repair.reason)
    ? "person"
    : "factory";
}

/** CI の失敗を直し始めてよいかを決めるときの、事実の一式。GitHub から読めなかった値は null。 */
export type CiRepairFacts = {
  readonly kind: WorkItemKind;
  readonly autoRun: boolean;
  /** PR を作った実行の、既定のブランチの名前。 */
  readonly defaultBranch: string | null;
  readonly baseRefName: string | null;
  /** 失敗を見つけた、先頭のコミット。 */
  readonly headSha: string;
  /** ファクトリーが最後に push したコミット。 */
  readonly pushedSha: string | null;
  readonly approved: boolean | null;
  readonly autoMerge: boolean | null;
  readonly commentIntake: CommentIntakeState;
  /**
   * PR のレビューの様子。
   *
   * `not_fixed` は、この先頭の指摘に、修正に渡らないか push されないものがあること。`unsent` は、人が送るか捨てるかを決めるレビューだけを待つこと。`unreadable` は、記録を読めないこと。
   */
  readonly review:
    "settled" | "pending" | "unsent" | "not_fixed" | "unreadable";
  /** 修正依頼が並んでいるか。 */
  readonly queued: boolean;
  readonly conflicting: boolean;
  /** 衝突が、人が動かないと解消されないか。 */
  readonly conflictNeedsPerson: boolean;
  /** 新しい作業を始めない、ファクトリー全体の理由。自動進行の切れは含めない。 */
  readonly factoryHolds: readonly CiRepairHold[];
};

// 理由ごとの、当たるか。`not_logged_in` は、外のコマンドで確かめるので、ここでは決めない。
function heldBy(
  facts: CiRepairFacts,
): Readonly<Record<Exclude<CiRepairHold, "not_logged_in">, boolean>> {
  const { factoryHolds } = facts;
  return {
    setup_item: isSetupKind(facts.kind),
    auto_run_off: !facts.autoRun,
    base_not_default:
      facts.defaultBranch === null || facts.baseRefName !== facts.defaultBranch,
    head_unverified: facts.headSha !== facts.pushedSha,
    review_state_unsafe: facts.approved !== false || facts.autoMerge !== false,
    limit_reached: facts.commentIntake === "paused_limit",
    findings_not_fixed: facts.review === "not_fixed",
    review_unsent: facts.review === "unsent",
    conflict_needs_person: facts.conflictNeedsPerson,
    state_unreadable: facts.review === "unreadable",
    review_pending: facts.review === "pending",
    request_queued: facts.queued,
    conflicting: facts.conflicting,
    usage_limited: factoryHolds.includes("usage_limited"),
    usage_threshold: factoryHolds.includes("usage_threshold"),
    held: factoryHolds.includes("held"),
    update_pending: factoryHolds.includes("update_pending"),
  };
}

/**
 * CI の失敗の原因を分け、直し始めてよいかを決める。
 *
 * 人が動く理由を、待てば解ける理由より先に言う。待っても始まらない失敗を、待っているように見せないため。
 *
 * @param facts 読んだ事実。
 * @returns 始めない理由。始めてよければ null。
 */
export function judgeCiRepair(facts: CiRepairFacts): CiRepairHold | null {
  const held = heldBy(facts);
  return (
    [...PERSON_HOLDS, ...FACTORY_HOLDS].find(
      (reason) => reason !== "not_logged_in" && held[reason],
    ) ?? null
  );
}

/**
 * 流し直しを頼んでから、新しい試行が現れるのを待つ長さ(ミリ秒)。
 *
 * 現れた試行が終わるまでの長さには、掛けない。長い CI を、途中で断念しないため。
 * 新しい試行のジョブが動いた後は、その動きから数え直す。続くジョブ(`needs`)の新しい ID は、前のジョブが終わるまで現れないため。
 */
export const CI_RERUN_APPEAR_MS = 10 * 60 * 1000;

/** 失敗したジョブを流し直した記録。1つの先頭のコミットに、1回だけである。 */
export type CiRerun = {
  /** 流し直しを頼んだときに、失敗していたジョブの ID。 */
  readonly jobIds: readonly number[];
  /** 頼む直前の時刻。 */
  readonly at: Date;
};

/** 流し直すジョブと、それが属するワークフローの実行の ID。 */
export type CiRerunTargets = {
  readonly jobIds: readonly number[];
  /** 重ならない。GitHub には、実行ごとに頼む。 */
  readonly runIds: readonly number[];
};

/**
 * 失敗したチェックから、流し直すジョブを決める。
 *
 * @param checks PR の先頭のコミットのチェック。
 * @returns 流し直すジョブ。失敗がないか、流し直せない失敗(GitHub Actions のジョブでないか、実行の ID が分からない)が1つでもあれば undefined。残りだけを流し直しても、CI は通らないため。
 */
export function ciRerunTargets(
  checks: HeadChecks["checks"],
): CiRerunTargets | undefined {
  const failed = checks.filter(({ outcome }) => isFailedOutcome(outcome));
  const jobs = failed.flatMap(({ job }) =>
    job === undefined || job.runId === null
      ? []
      : [{ id: job.id, runId: job.runId }],
  );
  return jobs.length === 0 || jobs.length < failed.length
    ? undefined
    : {
        jobIds: jobs.map(({ id }) => id),
        runIds: [...new Set(jobs.map(({ runId }) => runId))],
      };
}

// 流し直しを頼んだ時刻と、その後にジョブが始まったか終わった時刻のうち、いちばん新しいもの(UTC のミリ秒)。
function lastMoveMs({ at }: CiRerun, checks: HeadChecks["checks"]): number {
  return Math.max(
    at.getTime(),
    ...checks.flatMap(({ job }) =>
      [job?.startedAt, job?.completedAt].flatMap((time) =>
        time == null ? [] : [time.getTime()],
      ),
    ),
  );
}

/**
 * CI が動いていないときのチェックから、流し直しの結果を決める。通ったことは、PR の取り込みが書く。
 *
 * GitHub は、流し直したジョブに新しい ID を付ける。前の ID の失敗だけが見えるうちは、そのジョブの新しい試行がまだ現れていない。
 *
 * @param rerun 流し直した記録。
 * @param read 流し直した後に読んだチェック。
 * @param nowMs 今の時刻(UTC のミリ秒)。
 * @returns 断念する理由。まだ待つか、失敗が残っていなければ null。
 */
export function judgeCiRerun(
  rerun: CiRerun,
  read: Pick<HeadChecks, "checks" | "omitted">,
  nowMs: number,
): Extract<CiRepairGiveUp, "rerun_failed" | "rerun_missing"> | null {
  const failed = read.checks.filter(({ outcome }) => isFailedOutcome(outcome));
  // ジョブの情報を断られたチェックは、新しい試行かを見分けられないので、数えない。
  const failedAgain = failed.some(({ job, jobRefused }) =>
    job === undefined ? jobRefused !== true : !rerun.jobIds.includes(job.id),
  );
  if (failedAgain) return "rerun_failed";
  if (failed.length === 0 && read.omitted === 0) return null;
  return nowMs - lastMoveMs(rerun, read.checks) >= CI_RERUN_APPEAR_MS
    ? "rerun_missing"
    : null;
}
