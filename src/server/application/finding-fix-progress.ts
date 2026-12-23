import { findingHoldOf } from "@/server/application/finding-fix-hold";
import type { FindingFixHolds } from "@/server/application/finding-fix-holds";
import { handoffVerdictFromRecords } from "@/server/application/handoff-record-verdict";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FindingFixStore } from "@/server/application/ports/finding-fix-store";
import type { FixRereviewStore } from "@/server/application/ports/fix-rereview-store";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type { ReviewHandoffStore } from "@/server/application/ports/review-handoff-store";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type {
  PullRequestReviewItems,
  ReviewOriginResolver,
} from "@/server/application/resolve-review-origin";
import { isStartWait } from "@/server/application/start-blocks";
import type { automatedWorkIdle } from "@/server/application/start-conditions";
import { someEntryAnswers } from "@/server/domain/change-request";
import {
  type FindingEntryFacts,
  type FindingFixStatus,
  type FindingFixWait,
  type FixingState,
  judgeFindingFixOfOrigin,
  judgeFindingFixWait,
  type ReviewResultWaiting,
} from "@/server/domain/finding-fix-status";
import {
  judgePullRequestWait,
  reviewResultStageOf,
} from "@/server/domain/pull-request-wait";
import type { StartBlocker } from "@/server/domain/start-blocker";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

// 一覧の行が、待っている相手として出す、元の項目の ID と番号。
function linkOf(item: WorkItem): NonNullable<FindingFixWaiting["origin"]> {
  return { id: item.id, number: item.number };
}

// 待ちごとの、その待ちを決めた依頼の状態。依頼の状態から決まらない待ちは持たない。
const FIXING_STATE_OF_WAIT: Partial<Record<FindingFixWait, FixingState>> = {
  fix_queued: "queued",
  fix_usage_threshold: "usage_threshold",
  fix_usage_limit: "usage_limit",
  fix_running: "running",
};

/** レビューの結果の指摘1件の、直し方の状態。 */
export type FindingFixView = {
  /** レビュー報告の中での指摘の位置。0 から数える。 */
  readonly index: number;
} & (
  | { readonly status: Exclude<FindingFixStatus, "declined" | "answered"> }
  /** `reply` は、見送ったとき(`declined`)と答えたとき(`answered`)だけ持つ、修正の実行が書いた文。 */
  | {
      readonly status: "declined" | "answered";
      readonly reply: string;
    }
);

/** レビューの指摘の、直し方の進み具合を読む関数の組。 */
export type FindingFixProgress = {
  /**
   * レビューの実行の指摘ごとに、直し方の状態を返す。
   *
   * 状態を言えない指摘(渡していない、人が取り下げた、答えのない成功など)は含めない。
   *
   * @param reviewRunId 指摘を書いたレビューの実行の ID。
   * @returns 指摘の位置の順に並べた状態。
   */
  readonly findingsOf: (reviewRunId: string) => readonly FindingFixView[];
  /**
   * 確認待ちのレビューの項目が、指摘の修正かその後の再レビューを待っているかを返す。
   *
   * 待っている間は、人の出番ではない。人の出番の一覧、一覧のタブ、通知は、この答えで決める。
   * 人が解かないと始まらない依頼(設定が切れている、ラベルを確かめられない、自動進行が切れている)だけが残っているときは、待っていない。
   *
   * @param review レビューの項目。`runId` は、結果のタブが出す、いちばん新しい実行。実行がなければ null。
   * @returns 待っているもの。確認待ちでないとき、渡していないとき、決着したときは null。
   */
  readonly waitOf: (review: {
    readonly id: string;
    readonly status: WorkItemStatus;
    readonly runId: string | null;
  }) => FindingFixWait | null;
  /**
   * `waitOf` と同じ待ちに、待っている相手の元の項目を添えて返す。
   *
   * 一覧の行が、どの作業項目を待っているかを出すのに使う。
   *
   * @param review レビューの項目。`waitOf` と同じ。
   * @returns 待っているものと、相手の項目。待っていなければ null。
   */
  readonly waitingOf: (review: {
    readonly id: string;
    readonly status: WorkItemStatus;
    readonly runId: string | null;
  }) => FindingFixWaiting | null;
  /**
   * レビューの実行の、指摘を渡すかの判断が、まだ書かれておらず、ファクトリーが書くのを待つかを返す。
   *
   * `waitOf` の渡す待ちより広い。記録からは GitHub を読みに行ける(`read_pull_request`)ときも、判断が書かれるまでは待つ。
   * 確かめられる PR の判定が、判断の前に PR を挙げないために使う。人の出番の判断には使わない。
   * 記録から断ると決まるとき、「PR のレビュー」が切れているとき、人が片づける投稿(下書き、未送信のレビュー)があるときは、待たない。
   * 記録の値が正しくなくて例外が出たら、待たないとし、例外は `onError` に渡す。
   *
   * @param reviewRunId レビューの項目の、いちばん新しい実行の ID。
   */
  readonly handoffUndecided: (reviewRunId: string) => boolean;
  /**
   * ファクトリーが作った PR の確認待ちの項目が、その PR のいちばん新しいレビューの結果を待っているかを返す。
   *
   * 待っている間は、人の出番ではない。一覧のタブと、「おかえり」の「あなたの番」は、この答えで決める。
   * PR が衝突していて、人が動かす必要があるときは、待っていない。レビューが片付けば自動の解消が始まる衝突と、並べた自動の解消が始まるのを待つ衝突と、指摘の修正が始まるのを待つ衝突は、呼ぶ側が `conflicting` を偽にする(`conflictAwaitsReview`)。
   * 記録の値が正しくなくて例外が出たら、待っていないとし、例外は `onError` に渡す。
   *
   * @param pullRequest PR の項目と、最後の実行と、衝突しているかと、レビューの項目に着手できない理由を返す関数。
   * @returns 段階と、レビューの項目の番号。確認待ちでないとき、PR かレビューがないとき、待っていないときは null。
   */
  readonly reviewResultWaitOf: (
    pullRequest: ReviewedPullRequest,
  ) => ReviewResultWaiting | null;
};

/** レビューの結果を待っているかを決める、PR の項目の材料。 */
type ReviewedPullRequest = {
  readonly item: Pick<WorkItem, "id" | "status" | "effectiveProductId">;
  /** 項目の最後の実行。修正の実行は、PR を作った実行の PR を引き継いでいる。実行がなければ null。 */
  readonly run: {
    readonly repository: string;
    readonly repositoryId?: string | null | undefined;
    readonly prNumber: number | null;
  } | null;
  /** PR が既定のブランチと衝突していて、人が動かす必要があるか。 */
  readonly conflicting: boolean;
  /** レビューの項目に着手できない理由を返す。着手待ちのレビューの項目にだけ呼ぶ。 */
  readonly startBlockerOf: (review: WorkItem) => StartBlocker | null;
};

/**
 * 待っているものと、待っている相手の元の項目。
 *
 * `origin` は、指摘を渡す先か、修正を進める項目である。
 * 渡すのを待つときは、渡す判断が選ぶ元の項目を、修正を待つときは、修正の依頼を持つ項目を言う。
 * 再レビューを待つときと、相手を決められないときは null。
 */
type FindingFixWaiting = {
  readonly wait: FindingFixWait;
  readonly origin: { readonly id: string; readonly number: number } | null;
};

/**
 * レビューの指摘の、直し方の進み具合を読む関数を作る。
 *
 * 画面の指摘の横の印と、人の出番から外す判断が、この1つの読みを使う。状態は保存せず、読むたびに記録から決める。何も書かない。
 * 元の項目を削除した後は、並んだままの依頼は、始まらない(`start-next-work-item.ts` は、消えた項目の依頼を選ばない)。「修正中」とも、待っているとも言わない。
 * 待ちを決める間に、記録の値が正しくなくて例外が出たら、その項目は待っていないとして、人の出番に残す。例外は `onError` に渡す。一覧と状態の読み出し全体を、1行の誤りで止めないため。
 *
 * @param deps 依頼の中身を読む保存先と、指摘を渡す判断と、修正の後の再レビューの判断と、並んでいる依頼と、作業項目と、設定と、ラベルの確かめの記憶。
 *   `automatedIdle` は、人が頼んでいない作業を今は始められない理由(`automatedWorkIdle`)。
 *   `origins`、`pullRequests`、`runs`、`clock` は、指摘を渡す判断を、記録だけから決める(`handoffVerdictFromRecords`)のに使う。
 *   `origins`、`pullRequests`、`runs` は、PR の項目が待つレビューの項目と、その再レビューの待ちと、最後の実行も読む。
 * @returns 指摘ごとの状態と、待ちを返す関数の組。
 */
export function createFindingFixProgress(deps: {
  readonly entries: Pick<FindingFixStore, "listByReviewRun">;
  readonly handoffs: Pick<ReviewHandoffStore, "findByRunId" | "findUndecided">;
  readonly fixRereviews: Pick<FixRereviewStore, "listByWorkItem">;
  readonly changeRequests: Pick<ChangeRequestRepository, "findQueued">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly pullRequests: Pick<PullRequestIntakeStore, "findByWorkItem">;
  readonly origins: Pick<ReviewOriginResolver, "originForHandoff"> &
    Pick<PullRequestReviewItems, "reviewItemsOf">;
  readonly runs: Pick<RunRepository, "lastPushedSha"> & {
    /** `RunRepository.listLatest` のうち、実行の ID だけを読む。 */
    readonly listLatest: (
      workItemIds: readonly string[],
    ) => ReadonlyMap<string, { readonly id: string }>;
  };
  readonly clock: Clock;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly findingHolds: Pick<FindingFixHolds, "labelOf">;
  readonly automatedIdle: () => ReturnType<typeof automatedWorkIdle>;
  readonly onError: (error: unknown) => void;
}): FindingFixProgress {
  // 指摘の位置ごとに、その指摘を運んだ中身を集めて、状態を決める。位置の順に返す。
  // 元の項目が消えていれば、依頼は始まらないので、「修正中」の指摘は、状態を言わない。
  const judgementsOf = (reviewRunId: string) => {
    const byIndex = new Map<
      number,
      { workItemId: string; facts: FindingEntryFacts[] }
    >();
    for (const record of deps.entries.listByReviewRun(reviewRunId)) {
      const group = byIndex.get(record.findingIndex) ?? {
        workItemId: record.workItemId,
        facts: [],
      };
      group.facts.push(record.facts);
      byIndex.set(record.findingIndex, group);
    }
    return [...byIndex]
      .sort(([a], [b]) => a - b)
      .flatMap(([index, { workItemId, facts }]) => {
        const judgement = judgeFindingFixOfOrigin(
          facts,
          () => deps.workItems.findById(workItemId) !== undefined,
        );
        return judgement === null ? [] : [{ index, workItemId, judgement }];
      });
  };

  // 並んでいる依頼が、今は始まらない理由。人が解かないと始まらない(設定とラベルと、切れた自動進行)か、待てば始まる(使用率と利用の上限)か、始まる。
  const queuedState = (workItemId: string): FixingState => {
    const request = deps.changeRequests.findQueued(workItemId);
    if (request === undefined) return "queued";
    if (findingHoldOf(request, { ...deps, settings: deps.settings.get() })) {
      return "held";
    }
    // 人が今頼んだ中身を持つ依頼は、自動進行にも使用率にもよらず始まる(利用の上限だけは、すべての依頼を止める)。
    const human = someEntryAnswers("startsWithoutAutoRun", request.entries);
    switch (deps.automatedIdle()) {
      case "auto_run_off":
        return human ? "queued" : "held";
      case "usage_threshold":
        return human ? "queued" : "usage_threshold";
      case "usage_limited":
        return "usage_limit";
      case undefined:
        return "queued";
    }
  };

  // まだ渡していないレビューの、記録からの判断。人が何かしないと判断が書かれないとき(「PR のレビュー」が切れている、人が片づける投稿)と、候補がないときは undefined。
  // 「PR のレビュー」が切れている間は、見張りの回が流れないので、待たない。下書きを送るか、未送信のレビューを片付けるのは人なので、待たない。
  const undecidedHandoff = (runId: string) => {
    const settings = deps.settings.get();
    if (!settings.pullRequestReview) return undefined;
    const candidate = deps.handoffs.findUndecided(runId);
    if (candidate === undefined) return undefined;
    if (
      candidate.post === "posted_draft" ||
      candidate.post === "waiting_pending_review"
    ) {
      return undefined;
    }
    return handoffVerdictFromRecords(deps, candidate, settings);
  };

  // まだ渡していないレビューが、記録からは、待てば渡せるか。待てば渡せるときは、渡す先の元の項目を返す。
  const handoffPending = (
    runId: string,
  ): { readonly origin: FindingFixWaiting["origin"] } | null => {
    const decision = undecidedHandoff(runId);
    // 元の項目がなければ、判断は渡さないと断る(`judgeHandoffFromRecords`)ので、元の項目のないまま待つことはない。null の比較は、型を絞るためだけに置く。
    if (decision?.verdict.kind !== "wait" || decision.origin === null) {
      return null;
    }
    return { origin: linkOf(decision.origin.item) };
  };

  const waitingOf: FindingFixProgress["waitingOf"] = ({
    id,
    status,
    runId,
  }) => {
    if (status !== "reported" || runId === null) return null;
    const handedOff =
      deps.handoffs.findByRunId(runId)?.outcome === "handed_off";
    if (!handedOff) {
      const pending = handoffPending(runId);
      const wait = judgeFindingFixWait({
        handedOff,
        handoffPending: pending !== null,
        fixing: [],
        rereviewPending: false,
      });
      if (wait === null || pending === null) return null;
      return { wait, origin: pending.origin };
    }
    const settings = deps.settings.get();
    // 元の項目が消えていれば、修正も再レビューも進まない。
    const originGone = deps.entries
      .listByReviewRun(runId)
      .some(
        (record) => deps.workItems.findById(record.workItemId) === undefined,
      );
    if (originGone) return null;
    const fixing = judgementsOf(runId).flatMap(({ workItemId, judgement }) => {
      // 元の項目が1つでも消えていれば、上で返すので、ここで項目がないことはない。undefined の比較は、型を絞るためだけに置く。
      const origin = deps.workItems.findById(workItemId);
      if (judgement.status !== "fixing" || origin === undefined) return [];
      const state: FixingState =
        judgement.phase === "running" ? "running" : queuedState(workItemId);
      return [{ origin: linkOf(origin), state }];
    });
    const rereview =
      settings.reviewFindingFix && settings.pullRequestReview
        ? deps.fixRereviews.listByWorkItem(id).get(runId)
        : undefined;
    if (rereview?.kind === "invalid") throw rereview.error;
    const wait = judgeFindingFixWait({
      handedOff,
      handoffPending: false,
      fixing: fixing.map(({ state }) => state),
      rereviewPending: rereview?.kind === "pending",
    });
    if (wait === null) return null;
    // 待ちを決めた状態の依頼を持つ項目を、相手にする。再レビューの待ちは、相手を言わない。
    const target = fixing.find(
      ({ state }) => FIXING_STATE_OF_WAIT[wait] === state,
    );
    return {
      wait,
      origin: target === undefined ? null : target.origin,
    };
  };

  const safely = (
    review: Parameters<FindingFixProgress["waitingOf"]>[0],
  ): FindingFixWaiting | null => {
    try {
      return waitingOf(review);
    } catch (error) {
      deps.onError(error);
      return null;
    }
  };

  // 着手待ちのレビューの項目が、人が何もしなくても始まるか。使用率と利用の上限は、待てば始まる。開始日時の待ちは、長いことがあるので、始まるとはみなさない。
  const startsByItself = (blocker: StartBlocker | null): boolean =>
    deps.automatedIdle() !== "auto_run_off" &&
    (blocker === null || isStartWait(blocker));

  const reviewResultWait = ({
    item,
    run,
    conflicting,
    startBlockerOf,
  }: ReviewedPullRequest): ReviewResultWaiting | null => {
    if (item.status !== "in_review" || conflicting) return null;
    if (run === null || run.prNumber === null) return null;
    const review = deps.origins.reviewItemsOf(item, {
      repository: run.repository,
      repositoryId: run.repositoryId,
      prNumber: run.prNumber,
    }).items[0];
    if (review === undefined) return null;
    const wait = judgePullRequestWait({
      review: {
        status: review.status,
        // 段階だけを読むので、止めているものは読まない。
        causes: () => [],
        queue: {
          startsByItself: () => startsByItself(startBlockerOf(review)),
          rereview: () =>
            deps.pullRequests.findByWorkItem(review.id)?.rereviewPending !=
            null,
        },
        findingFixWait: () =>
          safely({
            id: review.id,
            status: review.status,
            // 報告の長い文を読まないように、要約だけを読む。
            runId: deps.runs.listLatest([review.id]).get(review.id)?.id ?? null,
          })?.wait ?? null,
        // 段階で言えない待ちなので、一覧の行ごとに読み足さない。
        unsettled: null,
      },
      // 段階で言えない待ちなので、読まない。
      changeRequest: null,
    });
    const stage = reviewResultStageOf(wait);
    return stage === null ? null : { stage, reviewNumber: review.number };
  };

  return {
    reviewResultWaitOf: (pullRequest) => {
      try {
        return reviewResultWait(pullRequest);
      } catch (error) {
        deps.onError(error);
        return null;
      }
    },
    findingsOf: (reviewRunId) =>
      judgementsOf(reviewRunId).map(({ index, judgement }): FindingFixView =>
        judgement.status === "declined" || judgement.status === "answered"
          ? { index, status: judgement.status, reply: judgement.reply }
          : { index, status: judgement.status },
      ),

    waitOf: (review) => safely(review)?.wait ?? null,
    waitingOf: safely,
    handoffUndecided: (reviewRunId) => {
      try {
        const decision = undecidedHandoff(reviewRunId);
        return decision !== undefined && decision.verdict.kind !== "refuse";
      } catch (error) {
        deps.onError(error);
        return false;
      }
    },
  };
}
