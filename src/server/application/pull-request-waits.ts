import type { CleanReviewCompletion } from "@/server/application/complete-clean-review";
import type { FactoryHold } from "@/server/application/factory-hold";
import {
  type FindingHold,
  findingHoldOf,
  findingSwitchOf,
} from "@/server/application/finding-fix-hold";
import type { FindingFixHolds } from "@/server/application/finding-fix-holds";
import type { FindingFixProgress } from "@/server/application/finding-fix-progress";
import type { OccupancyWait } from "@/server/application/occupancy-waits";
import { autoResumeReadyAtMs } from "@/server/application/paused-runs";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FixRereviewStore } from "@/server/application/ports/fix-rereview-store";
import type { InputRequestRepository } from "@/server/application/ports/input-request-repository";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type {
  ReviewLink,
  ReviewOriginResolver,
} from "@/server/application/resolve-review-origin";
import { resolveWorkItemStart } from "@/server/application/resolve-work-item-start";
import {
  isHeldByReview,
  type ReviewResolutionHold,
} from "@/server/application/review-resolution-hold";
import {
  isAccessBlocked,
  isStartWait,
  type StartBlocks,
} from "@/server/application/start-blocks";
import type {
  automatedWorkIdle,
  usageIdle,
} from "@/server/application/start-conditions";
import {
  type ChangeRequest,
  isFindingOnly,
  someEntryAnswers,
} from "@/server/domain/change-request";
import { inputState } from "@/server/domain/input-request";
import {
  judgePullRequestWait,
  type PullRequestWait,
  type PullRequestWaitCause,
  type PullRequestWaitStop,
  waitStopOf,
} from "@/server/domain/pull-request-wait";
import { latestImplementationRun } from "@/server/domain/run";
import type { StartBlocker } from "@/server/domain/start-blocker";
import { followsPullRequest, type WorkItem } from "@/server/domain/work-item";

/** 確認待ちの PR と、並んでいる修正依頼が、待っているものを読む関数の組。 */
export type PullRequestWaits = {
  /**
   * 確認待ちの項目の PR が、レビューと修正依頼の何を待っているかを返す。
   *
   * 再レビューの判断の記録を読めなければ、その判断は待っていないとし、例外は `onError` に渡す。ほかの待ちは、そのまま返す。
   *
   * @param item PR の項目。
   * @param runs 項目の実行。新しい順。
   * @returns 待っているもの。待つものがないときと、確認待ちでない項目と、PR を作る流れでない項目(初期設定など)は null。
   */
  readonly waitOf: (
    item: WorkItem,
    runs: readonly Run[],
  ) => PullRequestWait | null;
  /**
   * 並んでいる修正依頼を止めているものと、それを解く側を返す。
   *
   * @param request 並んでいる依頼。
   * @param origin 項目の、PR を作る側の最新の実行。なければ undefined。
   * @returns 止めているもの。枠を待つだけなら null。
   */
  readonly requestWaitOf: (
    request: ChangeRequest,
    origin: Run | undefined,
  ) => PullRequestWaitStop | null;
  /**
   * 並んでいる修正依頼に、人が今頼んだ中身を足したとき、それでも止めているものと、それを解く側を返す。
   *
   * ファクトリーが並べた衝突の解消を、人が頼み直したときに、すぐ始まるかを言うのに使う。
   * 自動進行の切れと使用率は、人の依頼を止めないので、見ない。
   * ログインと道具の確かめも、着手を止めるが、見ない。答えを覚えておらず、読むたびに claude と gh を動かすことになるため。
   *
   * @param workItemId PR の項目の ID。
   * @param origin 項目の、PR を作る側の最新の実行。なければ undefined。
   * @returns 止めているもの。枠を待つだけなら null。
   */
  readonly askedWaitOf: (
    workItemId: string,
    origin: Run | undefined,
  ) => PullRequestWaitStop | null;
};

const FINDING_HOLD_CAUSES: Readonly<Record<FindingHold, PullRequestWaitCause>> =
  {
    setting_off: "finding_off",
    review_off: "finding_review_off",
    label_gone: "finding_label_gone",
  };

function present<T>(values: readonly (T | undefined)[]): readonly T[] {
  return values.flatMap((value) => (value === undefined ? [] : [value]));
}

/**
 * 確認待ちの PR が待っているものを読む関数を作る。
 *
 * 確かめられる PR の一覧(`get-factory.ts`)と、項目の詳細(`get-work-item.ts`)が、同じ読みを使う。2つの答えを、食い違わせないため。
 * 状態は保存せず、読むたびに記録から決める。何も書かない。
 *
 * @param deps 記録の保存先と、着手の確かめが使うのと同じ印と判断。
 *   `automatedIdle` は、人が頼んでいない作業を今は始められない理由(`automatedWorkIdle`)。
 *   `humanIdle` は、人が頼んだ作業を今は始められない理由(人が頼んだものとした `usageIdle`)。
 *   `overlapOf` は、PR を作った実行の修正を今始めるとしたら、枠を使っている実行の何を待つか(`occupancyWaitOfFix`)。
 *   `hold` は、新しい作業の開始を止める印。
 *   `onError` は、再レビューの判断の記録を読めなかったときの、例外の出し先。
 * @returns PR の待ちと、修正依頼の待ちと、人が頼み直したときの待ちを返す関数の組。
 */
export function createPullRequestWaits(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly products: Pick<ProductRepository, "findById">;
  readonly runs: Pick<RunRepository, "listByWorkItem" | "listPaused">;
  readonly changeRequests: Pick<ChangeRequestRepository, "findQueued">;
  readonly inputRequests: Pick<InputRequestRepository, "findOpen">;
  readonly fixRereviews: Pick<FixRereviewStore, "listByWorkItem">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly blocks: Pick<StartBlocks, "get" | "reasonOf">;
  readonly findingHolds: Pick<FindingFixHolds, "labelOf">;
  readonly reviewHold: ReviewResolutionHold;
  readonly reviewLinks: Pick<ReviewOriginResolver, "reviewOf">;
  readonly findingFixes: Pick<
    FindingFixProgress,
    "waitOf" | "handoffUndecided"
  >;
  readonly cleanReviews: Pick<CleanReviewCompletion, "postPending">;
  readonly automatedIdle: () => ReturnType<typeof automatedWorkIdle>;
  readonly humanIdle: () => ReturnType<typeof usageIdle>;
  readonly overlapOf: (origin: Run) => OccupancyWait | undefined;
  readonly hold: Pick<FactoryHold, "active">;
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
}): PullRequestWaits {
  // レビューの項目に着手できない理由。`blocks` の印で決める。なければ null。
  const blockerOf = (
    reviewItemId: string,
    blocks: Pick<StartBlocks, "get" | "reasonOf">,
  ): StartBlocker | null => {
    const item = deps.workItems.findById(reviewItemId);
    if (item === undefined) return null;
    const repositories =
      item.effectiveProductId === null
        ? undefined
        : deps.products
            .findById(item.effectiveProductId)
            ?.repositories.map((repository) => repository.fullName);
    return resolveWorkItemStart(item, repositories, blocks, deps.clock.now())
      .startBlocker;
  };

  // レビューの項目に着手できない理由と、再開か続きを始められない理由。
  // 待ちの印は、確かめの印より先に出る(`StartBlocks.reasonOf`)。人が解く確かめの印が隠れないよう、確かめの印だけで決めた理由も足す。
  const blockersOf = (reviewItemId: string): readonly StartBlocker[] => {
    const checksOnly = {
      get: deps.blocks.get,
      reasonOf: (id: string) => deps.blocks.get(id)?.reason,
    };
    return [deps.blocks, checksOnly].flatMap((blocks) => {
      const blocker = blockerOf(reviewItemId, blocks);
      return blocker === null ? [] : [blocker];
    });
  };

  // 一時停止のレビューが、人が動くまで続かないなら、その理由。
  const pauseCauseOf = (
    reviewItemId: string,
  ): PullRequestWaitCause | undefined => {
    const run = deps.runs
      .listPaused()
      .find((paused) => paused.workItemId === reviewItemId);
    if (run === undefined) return "resume_needed";
    if (run.resumeRequestedAt !== null) return undefined;
    if (autoResumeReadyAtMs(run, deps.clock.now()) !== null) {
      return deps.settings.get().autoRun ? undefined : "auto_run_off";
    }
    return run.pauseReason === "user" ? "paused_by_person" : "resume_needed";
  };

  const answerCauseOf = (
    reviewItemId: string,
  ): PullRequestWaitCause | undefined => {
    const stop = deps.inputRequests.findOpen(reviewItemId);
    return stop !== undefined && inputState(stop) === "queued"
      ? undefined
      : "answer_needed";
  };

  // 着手待ち、一時停止、入力待ちのレビューを、止めているもの。
  // 再開と続きは、進めていた作業なので、着手の確かめと同じく、使用率では止まらない。
  const reviewCausesOf = ({
    id,
    status,
  }: ReviewLink): readonly PullRequestWaitCause[] => {
    const blockers = blockersOf(id);
    if (status === "todo") return present([...blockers, deps.automatedIdle()]);
    const own = status === "paused" ? pauseCauseOf(id) : answerCauseOf(id);
    return present([own, ...blockers, deps.humanIdle()]);
  };

  // 修正の実行が push した後、再レビューを始めるかの判断を待っているか。
  // 判断の前は、レビューの項目が確認待ちのまま残るが、この後にレビューが並ぶかもしれない。
  // 2つの設定のどちらかが切れている間は、再レビューは始まらないので、待たない(`finding-fix-progress.ts` と同じ)。
  // 値が正しくない行の判断と、読みが例外を投げたときは、待っていないとする。詳細と状態の読み出し全体を、1行の誤りで止めないため。
  // 読めた行の判断待ちは残す。これから再レビューが始まる PR を、別の行の誤りで、先に挙げないため。
  // ほかに待つものがなければ、その PR は、確かめられる PR に挙がる。正しくない行は、ひとりでに直らないので、待つとすると、PR がいつまでも挙がらず、人が気づけないため。
  const awaitsFixRereview = (reviewItemId: string): boolean => {
    const settings = deps.settings.get();
    if (!settings.reviewFindingFix || !settings.pullRequestReview) return false;
    try {
      const states = [
        ...deps.fixRereviews.listByWorkItem(reviewItemId).values(),
      ];
      for (const state of states) {
        if (state.kind === "invalid") deps.onError(state.error);
      }
      return states.some((state) => state.kind === "pending");
    } catch (error) {
      deps.onError(error);
      return false;
    }
  };

  const reviewFactsOf = (
    review: ReviewLink,
  ): NonNullable<Parameters<typeof judgePullRequestWait>[0]["review"]> => {
    // 最初に要るときに1回だけ読み、3つの材料で使い回す。何も待たない `reported` のレビューでは、どの材料も呼ばれるため。
    let read: readonly Run[] | undefined;
    const reviewRuns = () => {
      read ??= deps.runs.listByWorkItem(review.id);
      return read;
    };
    const latestRunId = () => reviewRuns()[0]?.id;
    return {
      status: review.status,
      causes: () => reviewCausesOf(review),
      queue: {
        // 一覧と詳細の段階(`reviewResultWaitOf`)と同じく、先に出る印だけで決める。隠れた印のうち、人が解くものは、`causes` が先に言う。
        startsByItself: () => {
          const blocker = blockerOf(review.id, deps.blocks);
          return (
            deps.automatedIdle() !== "auto_run_off" &&
            (blocker === null || isStartWait(blocker))
          );
        },
        rereview: () => review.rereviewPending,
      },
      // 待ちは、人の出番から外す判断と同じ関数(`waitOf`)で決める。
      findingFixWait: () => {
        const runId = latestRunId();
        return runId === undefined
          ? null
          : deps.findingFixes.waitOf({
              id: review.id,
              status: review.status,
              runId,
            });
      },
      unsettled: {
        rereview: () => awaitsFixRereview(review.id),
        handoff: () => {
          const runId = latestRunId();
          return (
            runId !== undefined && deps.findingFixes.handoffUndecided(runId)
          );
        },
        post: () => deps.cleanReviews.postPending(review.id, reviewRuns()),
      },
    };
  };

  // 指摘だけの依頼を、設定とラベルが止めているなら、その理由。
  const findingCauseOf = (
    request: ChangeRequest,
  ): PullRequestWaitCause | undefined => {
    if (!isFindingOnly(request.entries)) return undefined;
    const switches = {
      settings: deps.settings.get(),
      findingHolds: deps.findingHolds,
    };
    const hold = findingHoldOf(request, switches);
    if (hold !== null) return FINDING_HOLD_CAUSES[hold];
    return findingSwitchOf(request, switches) === undefined
      ? undefined
      : "finding_label_unverified";
  };

  // 依頼の中身によらず、項目に付いた印で止めているもの。
  const accessCauseOf = (
    workItemId: string,
  ): PullRequestWaitCause | undefined =>
    isAccessBlocked(deps.blocks.get(workItemId))
      ? "repository_unavailable"
      : undefined;
  const overlapCauseOf = (
    workItemId: string,
  ): PullRequestWaitCause | undefined => {
    const mark = deps.blocks.reasonOf(workItemId);
    return mark === "repository_busy" || mark === "pull_request_busy"
      ? mark
      : undefined;
  };

  const requestWaitOf: PullRequestWaits["requestWaitOf"] = (
    request,
    origin,
  ) => {
    const { workItemId, entries } = request;
    return waitStopOf(
      present<PullRequestWaitCause>([
        accessCauseOf(workItemId),
        findingCauseOf(request),
        isHeldByReview(request, origin, deps.reviewHold)
          ? "review_undecided"
          : undefined,
        // 人が今頼んだ中身を持つ依頼は、自動進行にも使用率にもよらず始まる。`automatedIdle` は、自動進行の切れを先に答えるので、人の依頼に使うと、利用の上限が隠れる。
        someEntryAnswers("startsWithoutAutoRun", entries)
          ? deps.humanIdle()
          : deps.automatedIdle(),
        overlapCauseOf(workItemId),
      ]),
    );
  };

  const askedWaitOf: PullRequestWaits["askedWaitOf"] = (workItemId, origin) =>
    waitStopOf(
      present<PullRequestWaitCause>([
        accessCauseOf(workItemId),
        deps.humanIdle(),
        // 人が予約した更新は、動いている作業が終わるまで止めを延ばし、その後に始まる。重なる作業が終わっても依頼は始まらないので、重なりより先に言う。
        deps.hold.active() ? "held" : undefined,
        // レビューの指摘の扱いを待つ自動の依頼は、着手の候補に入らず、重なりの印が付かない。印は読まず、枠を使っている実行から、その場で決める。
        origin === undefined ? undefined : deps.overlapOf(origin),
      ]),
    );

  return {
    waitOf: (item, runs) => {
      if (item.status !== "in_review" || !followsPullRequest(item.kind)) {
        return null;
      }
      const review = deps.reviewLinks.reviewOf(item, runs);
      const request = deps.changeRequests.findQueued(item.id);
      return judgePullRequestWait({
        review: review === null ? null : reviewFactsOf(review),
        changeRequest:
          request === undefined
            ? null
            : { stop: requestWaitOf(request, latestImplementationRun(runs)) },
      });
    },
    requestWaitOf,
    askedWaitOf,
  };
}
