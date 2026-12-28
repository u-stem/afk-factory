import { commentIntakeOf } from "@/server/application/comment-intake-state";
import type {
  AutomaticAttempt,
  ChangeRequestRepository,
} from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type {
  InReviewRun,
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { PullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { queueEntry } from "@/server/application/queue-change-request";
import type { ReviewResolutionHold } from "@/server/application/review-resolution-hold";
import {
  type AutoResolutionFacts,
  type AutoResolutionRefusal,
  judgeAutoResolution,
} from "@/server/domain/auto-resolution";
import { AUTO_CONFLICT_ENTRY_BODY } from "@/server/domain/change-request";

/**
 * 衝突している PR に、衝突の解消の依頼を、ファクトリーが並べるかを決めて、並べる。
 *
 * @param origin PR を作った実行。確認待ちのタスクの、最新の実行。
 * @param pullRequest GitHub から読んだ、開いている PR の取り込み先と先頭と、承認済みか、自動マージがあるか。
 */
export type QueueAutoConflictResolution = (
  origin: InReviewRun,
  pullRequest: ResolvablePullRequest,
) => void;

/** 衝突を解消してよいかを決めるのに使う、開いている PR の値。GitHub から読めなかった値は null。 */
export type ResolvablePullRequest = Pick<
  AutoResolutionFacts,
  "baseRefName" | "headSha" | "approved" | "autoMerge"
>;

/** PR ごとの事実(`pullRequestResolutionFacts`)を読む保存先と、レビューを待つかを答える関数。 */
export type PullRequestResolutionFactsDeps = {
  readonly runs: Pick<
    RunRepository,
    "findById" | "lastPushedSha" | "pushedAfter" | "pushedSince"
  >;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    "listMarksByPullRequest" | "lastAutomaticAttempt"
  >;
  /** PR のレビューのために、解消を待たせるか。着手の確かめと同じものを渡す。 */
  readonly reviewHold: ReviewResolutionHold;
  /** 人の依頼を挟まない修正の回数の上限を読む。 */
  readonly settings: Pick<FactorySettingsRepository, "get">;
};

/**
 * 衝突を解消してよいかの事実(`AutoResolutionFacts`)のうち、PR ごとに読むものを集める。何も書かない。
 *
 * 自動の解消を並べるときと、修正の実行に衝突の解消を載せるとき(`joinableStatus`)が、同じ事実を同じ読み方で使うため、ここに1つだけ置く。
 *
 * @param deps 保存先と、レビューを待つかを答える関数。
 * @param origin PR を作った実行。
 * @param pullRequest 開いている PR の値。
 * @param startingRunId 着手の直前の状態として読むときの、今の修正の実行の ID(`commentIntakeOf`)。省くと、今の状態を読む。
 */
export function pullRequestResolutionFacts(
  deps: PullRequestResolutionFactsDeps,
  origin: Run,
  pullRequest: ResolvablePullRequest,
  startingRunId?: string,
): Omit<AutoResolutionFacts, "conflicting" | "item" | "autoRun" | "queued"> {
  const attempt = deps.changeRequests.lastAutomaticAttempt(origin.id);
  return {
    defaultBranch: origin.defaultBranch,
    baseRefName: pullRequest.baseRefName,
    headSha: pullRequest.headSha,
    approved: pullRequest.approved,
    autoMerge: pullRequest.autoMerge,
    pushedSha: deps.runs.lastPushedSha(origin.id),
    commentIntake: commentIntakeOf(
      deps,
      origin.workItemId,
      origin.id,
      null,
      startingRunId,
    ),
    lastAttempt:
      attempt === undefined ? undefined : attemptResult(deps, origin, attempt),
    reviewUndecided: deps.reviewHold(origin),
  };
}

/**
 * 確認待ちの PR が既定のブランチと衝突しているとき、ファクトリーが自分で衝突の解消の依頼(`auto_conflict`)を並べるユースケースを作る。
 *
 * 人が「衝突の解消を頼む」を押すまで待たずに、自動進行が入っているときに、人が戻る前に PR をマージできる状態にするため。
 * 並べてよいかは、事実の一式から決める(`judgeAutoResolution`)。事実は、保存先から読む。メモリの記憶には頼らず、サーバーを起こし直しても同じ答えになる。
 * 並べるのは、新しい依頼だけである。並んでいる依頼があれば、足さない。前の失敗した修正の実行の GitHub のコメントは、持ち越さない(`queueEntry` の `carryOver`)。
 * 前の自動の解消の結果は、保存先の事実から読む。一番新しい自動の解消が push せずに終わり、その後にファクトリーが push していなければ、並べない。
 * 始めた実行が push しなかったときと、実行を始める前に人が取り下げたときを、同じに扱う。取り下げた依頼を、次の確かめで並べ直さないため。
 * PR のレビューが実行中か、その指摘を渡すかが決まっていない間は、並べない(`reviewHold`)。ほかの条件をすべて満たすときは、レビューを待っている印を付け、ほかのときは外す(`setAwaitsReview`)。
 * 読む前と並べる前の間に、await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 * 並べたら、着手の確かめを促す(`queueEntry`)。実行を始めるのは、着手の確かめである。
 * 実行は、人が頼んだ依頼ではないので、自動進行が切れていれば始まらず、使用率が高ければ始まらず、先頭がファクトリーの push と違えば `head_changed` で終わる。
 *
 * @param deps タスク、実行、修正依頼、設定の保存先と、衝突の印の置き場と、時刻と ID の ports、並べた後に着手の確かめを促す関数。
 * @returns PR の取り込みが、衝突の印を付けた直後に呼ぶ関数。
 */
export function createQueueAutoConflictResolution(
  deps: PullRequestResolutionFactsDeps & {
    readonly workItems: Pick<WorkItemRepository, "findById">;
    readonly changeRequests: Pick<
      ChangeRequestRepository,
      "add" | "appendToQueued" | "findQueued" | "findByRunId"
    >;
    readonly conflicts: Pick<PullRequestConflicts, "has" | "setAwaitsReview">;
    readonly clock: Clock;
    readonly idGenerator: IdGenerator;
    /** 新しい依頼を並べた後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
    readonly onMayStart: () => void;
  },
): QueueAutoConflictResolution {
  // 並べなければ、その理由を返す。並べたときと、タスクを引けないときは undefined。
  const queueOrRefuse = (
    ...[origin, pullRequest]: Parameters<QueueAutoConflictResolution>
  ): AutoResolutionRefusal | undefined => {
    // 衝突していない PR が大半なので、安い確かめから先に行い、ほかの事実は読まない。
    const conflicting = deps.conflicts.has(origin.id);
    if (!conflicting) return "not_conflicting";
    const { autoRun } = deps.settings.get();
    if (!autoRun) return "auto_run_off";
    const queued = deps.changeRequests.findQueued(origin.workItemId);
    if (queued !== undefined) return "already_queued";
    // 削除の印を付けたタスクは、引けない。PR は読むが、衝突の解消は並べない。
    const item = deps.workItems.findById(origin.workItemId);
    if (item === undefined) return undefined;
    const verdict = judgeAutoResolution({
      conflicting,
      item,
      autoRun,
      queued: false,
      ...pullRequestResolutionFacts(deps, origin, pullRequest),
    });
    if (!verdict.ok) return verdict.reason;
    // 決まりに合うと分かってから、ID を使う。
    queueEntry(
      deps,
      item.id,
      origin.id,
      {
        id: deps.idGenerator.generate(),
        kind: "auto_conflict",
        github: null,
        body: AUTO_CONFLICT_ENTRY_BODY,
      },
      { carryOver: false },
    );
    return undefined;
  };
  return (origin, pullRequest) => {
    const refusal = queueOrRefuse(origin, pullRequest);
    deps.conflicts.setAwaitsReview(origin.id, refusal === "review_undecided");
  };
}

// 前の自動の解消の、push した結果。
// 実行を始めた依頼は、その実行が push したコミットと、その実行より後の push で決める。
// 実行を始める前に、人が取り下げた依頼は、push せずに終わったものとして扱う。依頼した時刻より後の push で、解く。
function attemptResult(
  deps: {
    readonly runs: Pick<
      RunRepository,
      "findById" | "pushedAfter" | "pushedSince"
    >;
  },
  origin: Pick<Run, "id">,
  attempt: AutomaticAttempt,
): { readonly pushedSha: string | null; readonly pushedSince: boolean } {
  if (attempt.runId === null) {
    return {
      pushedSha: null,
      pushedSince: deps.runs.pushedSince(origin.id, attempt.requestedAt),
    };
  }
  return {
    pushedSha: deps.runs.findById(attempt.runId)?.pushedSha ?? null,
    pushedSince: deps.runs.pushedAfter(origin.id, attempt.runId),
  };
}
