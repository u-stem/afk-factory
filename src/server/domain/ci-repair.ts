import type { CommentIntakeState } from "@/server/domain/comment-intake";
import {
  type HeadChecks,
  isFailedOutcome,
} from "@/server/domain/commit-checks";
import { findingStateReason } from "@/server/domain/finding-fix-eligibility";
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
 * - `setup_item`: 初期設定のタスクである
 * - `auto_run_off`: 自動進行が切れている
 * - `base_not_default`: PR の取り込み先が、既定のブランチだと確かめられない
 * - `head_unverified`: PR の先頭が、ファクトリーが最後に push したコミットだと確かめられない
 * - `review_state_unsafe`: PR が承認済みか、自動マージが設定されているか、どちらかを読めない
 * - `ci_fix_limit`: 人の依頼を挟まない、CI の失敗の修正が、上限(設定の `ciFixLimit`)まで続いている
 * - `limit_reached`: 人の依頼を挟まない修正が、上限まで続いている
 * - `findings_not_fixed`: この先頭のレビューの指摘が、修正に渡らないか、渡っても push されていない
 * - `review_unsent`: 人が送るか捨てるかを決めるレビュー(下書き、未送信のもの)が、GitHub に残っている
 * - `review_needs_person`: PR のレビューかその指摘の扱いが、人が動くまで進まない(答え待ち、始められないレビューなど)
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
  "ci_fix_limit",
  "limit_reached",
  "findings_not_fixed",
  "review_unsent",
  "review_needs_person",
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
 * - `repair_unsupported`: 原因は分かったが、ファクトリーが自分で直す動きを持たない。前の版が書いた値で、今は書かない
 * - `fix_withdrawn`: 並べた修正の依頼を、始まる前に人が取り下げた
 * - `fix_not_pushed`: 修正の実行が、何も push せずに終わった
 * - `rerun_failed`: PR に関わらない失敗を1回流し直したが、また落ち、原因を分け直しても PR に関わらない
 * - `rerun_refused`: 流し直しを、GitHub に断られたか、頼めなかった
 * - `rerun_missing`: 流し直しを頼んだが、新しい試行が始まったことを確かめられない
 * - `rerun_unavailable`: 流し直すジョブか、それが属するワークフローの実行を、確かめられない
 */
const GIVE_UPS = [
  "materials_unreadable",
  "cause_undecided",
  "diagnosis_failed",
  "repair_unsupported",
  "fix_withdrawn",
  "fix_not_pushed",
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

/** 1つの PR で、人の依頼を挟まずに続けて始められる、CI の失敗の修正の数の上限の既定。設定で変えられる(`count-limits.ts`)。 */
export const CI_FIX_LIMIT = 2;

/**
 * 人の依頼を挟まずに続いた、CI の失敗の修正の数を数える。
 *
 * 依頼の記録から数えるので、サーバーを起こし直しても変わらない。
 * 実行を始めた修正は、push せずに終わっても数える。始まる前に取り下げた依頼は、数えない。
 * ほかの中身と並んだ修正を見送った依頼も、数えない。ログを読めないなどの理由でファクトリーが見送らせただけで、一度も直さずに上限に達するのを防ぐため。
 * エージェントが自分の判断で見送った依頼も、同じに数えない。保存した答えからは、見送らせたものと見分けられないため。
 *
 * @param newestFirst 同じ PR の、すべての依頼の印。新しい順。`hasHumanEntry` は人が今頼んだ中身を持つか、`hasCiEntry` は落ちた CI の修正を持つか、`ciFixDeclined` はほかの中身と並んだその修正を見送ったか。
 */
export function ciFixStreak(
  newestFirst: readonly {
    readonly runId: string | null;
    readonly withdrawn: boolean;
    readonly hasHumanEntry: boolean;
    readonly hasCiEntry: boolean;
    readonly ciFixDeclined: boolean;
  }[],
): number {
  let streak = 0;
  for (const request of newestFirst) {
    if (request.runId === null && request.withdrawn) continue;
    if (request.hasHumanEntry) break;
    if (
      request.runId !== null &&
      request.hasCiEntry &&
      !request.ciFixDeclined
    ) {
      streak += 1;
    }
  }
  return streak;
}

/**
 * ほかの依頼と並んだ、落ちた CI の修正を、直さずに見送る理由。
 *
 * - `auto_run_off`: 自動進行が切れている
 * - `head_moved`: PR の先頭が、CI が落ちたコミットから動いた(どちらかが分からないときも含む)
 * - `approved`: PR が承認済みか、承認を読めない
 * - `auto_merge`: PR に自動マージが設定されているか、読めない
 * - `log_unreadable`: 失敗したジョブのログを読めない
 * - `base_not_merged`: 取り込み先の新しい変更との組み合わせが原因なのに、既定のブランチを取り込んでいない(取り込めなかったときを含む)
 */
export type CiDeclineReason =
  | "auto_run_off"
  | "head_moved"
  | "approved"
  | "auto_merge"
  | "log_unreadable"
  | "base_not_merged";

/**
 * ほかの依頼と並んだ、落ちた CI の修正を、直してよいかを決める。ログを読む前と、既定のブランチを取り込む前に使う。
 *
 * 人の依頼と並んだ実行は、自動進行と PR の状態によらず始まるので、CI の修正だけを、ここで確かめ直す。
 *
 * @param input `failedHeadSha` は CI が落ちたコミットで、分からなければ undefined。ほかは `findingStateReason` と同じ。
 * @returns 直してはいけない理由。直してよければ undefined。
 */
export function ciDeclineReason(input: {
  readonly autoRun: boolean;
  readonly failedHeadSha: string | undefined;
  readonly head: string | undefined;
  readonly approved: boolean | null;
  readonly autoMerge: boolean | null;
}): Exclude<CiDeclineReason, "log_unreadable" | "base_not_merged"> | undefined {
  if (!input.autoRun) return "auto_run_off";
  return input.failedHeadSha === undefined
    ? "head_moved"
    : findingStateReason({ ...input, reviewedHeadSha: input.failedHeadSha });
}

/** 並べた修正の、依頼と実行の様子。 */
export type CiFixProgress = {
  /** 依頼が、始まる前に取り下げられたか。 */
  readonly withdrawn: boolean;
  /** 依頼が始めた実行。始まっていなければ null。 */
  readonly run: {
    readonly ended: boolean;
    readonly pushed: boolean;
  } | null;
  /** 落ちた CI の修正を、直さないと答えたか。 */
  readonly declined: boolean;
};

/** 並べた修正の結果。`reason` は、直さないと決めたときだけ持つ。 */
export type CiFixOutcome =
  | { readonly state: "pushed" | "superseded" }
  | {
      readonly state: "gave_up";
      readonly reason: Extract<
        CiRepairGiveUp,
        "fix_withdrawn" | "fix_not_pushed"
      >;
    };

/**
 * 並べた修正の結果を、依頼と実行の様子から決める。
 *
 * ほかの依頼と一緒の実行が、CI の修正だけを断って push したときは、先頭が替わったものとする。新しい先頭の CI で、見つけ直すため。
 *
 * @param progress 依頼と実行の様子。
 * @returns 結果。まだ並んでいるか、実行が終わっていなければ null。
 */
export function judgeCiFix({
  withdrawn,
  run,
  declined,
}: CiFixProgress): CiFixOutcome | null {
  if (run === null) {
    return withdrawn ? { state: "gave_up", reason: "fix_withdrawn" } : null;
  }
  if (!run.ended) return null;
  if (!run.pushed) return { state: "gave_up", reason: "fix_not_pushed" };
  return { state: declined ? "superseded" : "pushed" };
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
  /** 人の依頼を挟まずに続いた、CI の失敗の修正の数(`ciFixStreak`)。 */
  readonly ciFixes: number;
  /** 続けて始められる、CI の失敗の修正の数の上限(設定の `ciFixLimit`)。 */
  readonly ciFixLimit: number;
  /**
   * PR のレビューの様子。
   *
   * `not_fixed` は、この先頭の指摘に、修正に渡らないか push されないものがあること。`unsent` は、人が送るか捨てるかを決めるレビューだけを待つこと。`needs_person` は、レビューかその指摘の扱いが、人が動くまで進まないこと。`unreadable` は、記録を読めないこと。
   */
  readonly review:
    | "settled"
    | "pending"
    | "unsent"
    | "needs_person"
    | "not_fixed"
    | "unreadable";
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
    ci_fix_limit: facts.ciFixes >= facts.ciFixLimit,
    limit_reached: facts.commentIntake === "paused_limit",
    findings_not_fixed: facts.review === "not_fixed",
    review_unsent: facts.review === "unsent",
    review_needs_person: facts.review === "needs_person",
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

/**
 * 頼んだ流し直しが、始まったと言えない理由。断念した理由のうち、流し直して落ちた(`rerun_failed`)とは言えないもの。
 */
const CI_RERUN_PROBLEMS = [
  "rerun_refused",
  "rerun_missing",
] as const satisfies readonly CiRepairGiveUp[];

export type CiRerunProblem = (typeof CI_RERUN_PROBLEMS)[number];

/**
 * 値が `CiRerunProblem` かを答える。
 *
 * @param value 確かめる値。
 */
export function isCiRerunProblem(value: unknown): value is CiRerunProblem {
  return isOneOf(CI_RERUN_PROBLEMS, value);
}

/** 失敗したジョブの流し直しの頼み。1つの先頭のコミットに、1回だけである。 */
export type CiRerunRequest = {
  /** 流し直しを頼んだときに、失敗していたジョブの ID。 */
  readonly jobIds: readonly number[];
  /** 頼む直前の時刻。 */
  readonly at: Date;
};

/** 失敗したジョブの流し直しを頼んだ記録。 */
export type CiRerun = CiRerunRequest & {
  /** 始まったと言えない理由。始まったか、結果を待っていれば null。人が流し直して、原因を分け直しても残る。 */
  readonly problem: CiRerunProblem | null;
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
function lastMoveMs(
  { at }: CiRerunRequest,
  checks: HeadChecks["checks"],
): number {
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
 * @param rerun 流し直しの頼み。
 * @param read 流し直した後に読んだチェック。
 * @param nowMs 今の時刻(UTC のミリ秒)。
 * @returns `failed_again` は、新しい試行が落ちた。前と別の失敗のことがあるので、原因を分け直す。`missing` は、新しい試行を確かめられない。まだ待つか、失敗が残っていなければ null。
 */
export function judgeCiRerun(
  rerun: CiRerunRequest,
  read: Pick<HeadChecks, "checks" | "omitted">,
  nowMs: number,
): "failed_again" | "missing" | null {
  const failed = read.checks.filter(({ outcome }) => isFailedOutcome(outcome));
  // ジョブの情報を断られたチェックは、新しい試行かを見分けられないので、数えない。
  const failedAgain = failed.some(({ job, jobRefused }) =>
    job === undefined ? jobRefused !== true : !rerun.jobIds.includes(job.id),
  );
  if (failedAgain) return "failed_again";
  if (failed.length === 0 && read.omitted === 0) return null;
  return nowMs - lastMoveMs(rerun, read.checks) >= CI_RERUN_APPEAR_MS
    ? "missing"
    : null;
}
