import type { CleanReviewCompletion } from "@/server/application/complete-clean-review";
import { conflictAwaitsReview } from "@/server/application/conflict-review-wait";
import type { CurrentCiRepair } from "@/server/application/current-ci-repair";
import type { FactoryStop } from "@/server/application/factory-stops";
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
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { PullRequestConflicts } from "@/server/application/pull-request-conflicts";
import type { PullRequestReviewItems } from "@/server/application/resolve-review-origin";
import { resolveWorkItemStart } from "@/server/application/resolve-work-item-start";
import {
  isHeldByReview,
  type QueuedReviewHold,
} from "@/server/application/review-resolution-hold";
import {
  isAccessBlocked,
  isStartWait,
  type StartBlocks,
} from "@/server/application/start-blocks";
import type { automatedWorkIdle } from "@/server/application/start-conditions";
import {
  type ChangeRequest,
  isFindingOnly,
  someEntryAnswers,
} from "@/server/domain/change-request";
import { ciRepairActor } from "@/server/domain/ci-repair";
import { inputState } from "@/server/domain/input-request";
import {
  type FactoryWait,
  factoryWaitOf,
  judgePullRequestWait,
  type PullRequestWait,
  type PullRequestWaitCause,
  type PullRequestWaitStop,
  waitStopOf,
} from "@/server/domain/pull-request-wait";
import { latestImplementationRun } from "@/server/domain/run";
import type { StartBlocker } from "@/server/domain/start-blocker";
import { followsPullRequest, type WorkItem } from "@/server/domain/work-item";

/** 待ちを決めるのに使う、PR のタスクの値。 */
type PullRequestItem = Pick<
  WorkItem,
  "id" | "status" | "kind" | "effectiveProductId"
>;

/**
 * 再レビューの判断の記録を読めないときの扱い。
 *
 * - `skip`: その判断を待っていないとし、ほかの待ちを見る
 * - `throw`: 例外を投げ、タスクの全体を読めないとする
 */
type InvalidRereview = "skip" | "throw";

/** 確認待ちの PR と、並んでいる修正依頼が、待っているものを読む関数の組。 */
export type PullRequestWaits = {
  /**
   * 確認待ちのタスクの PR が、レビューと修正依頼と CI の失敗の扱いの何を待っているかを返す。
   *
   * 再レビューの判断の記録を読めなければ、その判断は待っていないとし、例外は `onError` に渡す。ほかの待ちは、そのまま返す。
   *
   * @param item PR のタスク。
   * @param runs タスクの実行。新しい順。
   * @returns 待っているもの。待つものがないときと、確認待ちでないタスクと、PR を作る流れでないタスク(初期設定など)と、ほかの記録を読めないタスクは null。
   */
  readonly waitOf: (
    item: PullRequestItem,
    runs: readonly Run[],
  ) => PullRequestWait | null;
  /**
   * 確認待ちのタスクの PR が、人が何もしなくてもファクトリーが進めるのを待っているときの、待っているものを返す。
   *
   * 一覧の区切りと、「おかえり」の「あなたの番」が、この答えだけで決める。決まりは、domain の `factoryWaitOf` にある。
   *
   * @param item PR のタスク。
   * @param runs タスクの実行を、新しい順に返す関数。確認待ちの、PR を作る流れのタスクでだけ呼ぶ。中で例外が出ても、このタスクだけを人の出番に残すために、値でなく関数で受ける。
   * @returns 待っているもの。人の出番のタスクと、`waitOf` が null を返すタスクと、待ちを決めるのに読んだ記録が正しくないタスクは null。先に決まった待ちのために読まなかった記録は、見ない。
   */
  readonly factoryWaitOf: (
    item: PullRequestItem,
    runs: () => readonly Run[],
  ) => FactoryWait | null;
  /**
   * 確認待ちのタスクの PR の、レビューの側の待ちだけを返す。
   *
   * CI の失敗を直し始めてよいかの確かめ(`createCiReviewHold`)が使う。修正依頼と CI の失敗は見ない。
   * 記録の値が正しくないときの例外は、受けない。読めないのに、待つものがないと答えないためである。
   *
   * @param item PR のタスク。
   * @param origin PR を作った実行。
   */
  readonly reviewWaitOf: (
    item: PullRequestItem,
    origin: Run,
  ) => PullRequestWait | null;
  /**
   * 並んでいる修正依頼を止めているものと、それを解く側を返す。
   *
   * @param request 並んでいる依頼。
   * @param origin タスクの、PR を作る側の最新の実行。なければ undefined。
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
   * ログインと道具の確かめも、着手を止めるが、見ない(`factoryStopsOf`)。
   *
   * @param workItemId PR のタスクの ID。
   * @param origin タスクの、PR を作る側の最新の実行。なければ undefined。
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

// 新しい作業を始めない、ファクトリー全体の理由ごとの、止めているもの。枠を待つだけの `busy` は、止めているものと言わない。
// 理由を足したときの漏れは、型が断る。
const STOP_CAUSES = {
  usage_limited: "usage_limited",
  usage_threshold: "usage_threshold",
  held: "held",
  auto_run_off: "auto_run_off",
  update_pending: "update_pending",
  busy: null,
} as const satisfies Record<
  Exclude<FactoryStop, "busy">,
  PullRequestWaitCause
> & { readonly busy: null };

function present<T>(values: readonly (T | undefined)[]): readonly T[] {
  return values.flatMap((value) => (value === undefined ? [] : [value]));
}

/**
 * 確認待ちの PR が待っているものを読む関数を作る。
 *
 * 確かめられる PR の一覧(`get-factory.ts`)、タスクの一覧(`list-work-items.ts`)、タスクの詳細(`get-work-item.ts`)が、同じ読みを使う。答えを、食い違わせないため。
 * 状態は保存せず、読むたびに記録から決める。何も書かない。
 * 記録の値が正しくなくて例外が出たら、そのタスクは待っていないとして、人の出番に残す。例外は `onError` に渡す。一覧と状態の読み出し全体を、1件の誤りで止めないため。
 * 再レビューの判断の記録だけは、`waitOf` では、その判断だけを待っていないとして、ほかの待ちを返す。
 *
 * @param deps 記録の保存先と、着手の確かめが使うのと同じ印と判断。
 *   `automatedIdle` は、人が頼んでいない作業を今は始められない理由(`automatedWorkIdle`)。
 *   `factoryStops` は、新しい作業を始めない、ファクトリー全体の理由(`factoryStopsOf`)。引数は、人が頼んだ作業か。
 *   `overlapOf` は、PR を作った実行の修正を今始めるとしたら、枠を使っている実行の何を待つか(`occupancyWaitOfFix`)。
 *   `onError` は、記録を読めなかったときの、例外の出し先。
 * @returns PR の待ちと、修正依頼の待ちと、人が頼み直したときの待ちを返す関数の組。
 */
export function createPullRequestWaits(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly products: Pick<ProductRepository, "findById">;
  readonly runs: Pick<RunRepository, "listByWorkItem" | "listPaused"> & {
    /** `RunRepository.listLatest` のうち、実行の ID だけを読む。 */
    readonly listLatest: (
      workItemIds: readonly string[],
    ) => ReadonlyMap<string, { readonly id: string }>;
  };
  readonly pullRequests: Pick<PullRequestIntakeStore, "findByWorkItem">;
  readonly changeRequests: Pick<ChangeRequestRepository, "findQueued">;
  readonly inputRequests: Pick<InputRequestRepository, "findOpen">;
  readonly fixRereviews: Pick<FixRereviewStore, "listByWorkItem">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly blocks: Pick<StartBlocks, "get" | "reasonOf">;
  readonly findingHolds: Pick<FindingFixHolds, "labelOf">;
  readonly reviewHold: QueuedReviewHold;
  readonly reviewLinks: Pick<PullRequestReviewItems, "reviewItemsOf">;
  /** PR が既定のブランチと衝突している、PR を作った実行の印。 */
  readonly conflicts: Pick<PullRequestConflicts, "has" | "awaitsReview">;
  readonly findingFixes: Pick<
    FindingFixProgress,
    "readWaitOf" | "handoffUndecided"
  >;
  readonly cleanReviews: Pick<CleanReviewCompletion, "postPending">;
  readonly automatedIdle: () => ReturnType<typeof automatedWorkIdle>;
  readonly factoryStops: (humanWork: boolean) => readonly FactoryStop[];
  readonly overlapOf: (origin: Run) => OccupancyWait | undefined;
  /** PR の、まだ片づいていない CI の失敗を読む。 */
  readonly ciRepair: CurrentCiRepair;
  readonly clock: Clock;
  readonly onError: (error: unknown) => void;
}): PullRequestWaits {
  // ファクトリー全体の理由のうち、止めているものとして言うもの。
  const factoryCausesOf = (
    humanWork: boolean,
  ): readonly PullRequestWaitCause[] =>
    deps.factoryStops(humanWork).flatMap((stop) => STOP_CAUSES[stop] ?? []);
  // 人が今頼んだ中身を持つ依頼は、自動進行にも使用率にもよらず始まる。
  const requestFactoryCausesOf = ({ entries }: ChangeRequest) =>
    factoryCausesOf(someEntryAnswers("startsWithoutAutoRun", entries));

  // レビューのタスクに着手できない理由。`blocks` の印で決める。なければ null。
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

  // レビューのタスクに着手できない理由と、再開か続きを始められない理由。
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
  // ファクトリー全体の理由は、CI か重なりの待ちより先に言う。待ちが解けても、始まらないため。
  // ほかのタスクの理由よりは、後に言う。開始日時を待つ PR を、短い止めの間だけ人の出番から外さないため。
  // 並べ替えるのは、先に出る理由が CI か重なりの待ちのときだけである。隠れた確かめの印(拡張リポジトリを取り込めないなど)を、前に出さないため。
  const reviewCausesOf = ({
    id,
    status,
  }: WorkItem): readonly PullRequestWaitCause[] => {
    const blockers = blockersOf(id);
    const [first] = blockers;
    const stops = factoryCausesOf(status !== "todo");
    const causes =
      first !== undefined && isStartWait(first)
        ? [...stops, ...blockers]
        : [...blockers, ...stops];
    if (status === "todo") return causes;
    const own = status === "paused" ? pauseCauseOf(id) : answerCauseOf(id);
    return present([own, ...causes]);
  };

  // 修正の実行が push した後、再レビューを始めるかの判断を待っているか。
  // 判断の前は、レビューのタスクが確認待ちのまま残るが、この後にレビューが並ぶかもしれない。
  // 2つの設定のどちらかが切れている間は、再レビューは始まらないので、待たない(`finding-fix-progress.ts` と同じ)。
  // `skip` では、値が正しくない行の判断と、読みが例外を投げたときは、待っていないとする。詳細と状態の読み出し全体を、1行の誤りで止めないため。
  // 読めた行の判断待ちは残す。これから再レビューが始まる PR を、別の行の誤りで、先に挙げないため。
  // ほかに待つものがなければ、その PR は、確かめられる PR に挙がる。正しくない行は、ひとりでに直らないので、待つとすると、PR がいつまでも挙がらず、人が気づけないため。
  const awaitsFixRereview = (
    reviewItemId: string,
    invalidRereview: InvalidRereview,
  ): boolean => {
    const settings = deps.settings.get();
    if (!settings.reviewFindingFix || !settings.pullRequestReview) return false;
    const read = () => {
      const states = [
        ...deps.fixRereviews.listByWorkItem(reviewItemId).values(),
      ];
      for (const state of states) {
        if (state.kind !== "invalid") continue;
        if (invalidRereview === "throw") throw state.error;
        deps.onError(state.error);
      }
      return states.some((state) => state.kind === "pending");
    };
    if (invalidRereview === "throw") return read();
    try {
      return read();
    } catch (error) {
      deps.onError(error);
      return false;
    }
  };

  const reviewFactsOf = (
    review: WorkItem,
    invalidRereview: InvalidRereview,
  ): NonNullable<Parameters<typeof judgePullRequestWait>[0]["review"]> => {
    // 報告の長い文を読まないように、ID だけを読む。
    const latestRunId = () =>
      deps.runs.listLatest([review.id]).get(review.id)?.id;
    return {
      status: review.status,
      causes: () => reviewCausesOf(review),
      queue: {
        // 先に出る印だけで決める。隠れた印のうち、人が解くものは、`causes` が先に言う。
        startsByItself: () => {
          const blocker = blockerOf(review.id, deps.blocks);
          return (
            deps.automatedIdle() !== "auto_run_off" &&
            (blocker === null || isStartWait(blocker))
          );
        },
        rereview: () =>
          deps.pullRequests.findByWorkItem(review.id)?.rereviewPending != null,
      },
      // 待ちは、レビューのタスクを人の出番から外す判断(`waitOf`)と同じ決まりで決める。読めないときに続きを見ないよう、例外は受けずに投げる方を使う。
      findingFixWait: () => {
        const runId = latestRunId();
        if (runId === undefined) return null;
        const errors: Error[] = [];
        const wait = deps.findingFixes.readWaitOf(
          { id: review.id, status: review.status, runId },
          invalidRereview === "skip"
            ? (error) => {
                errors.push(error);
              }
            : undefined,
        );
        // 待ちがなければ、続く `awaitsFixRereview` が同じ行を読んで `onError` に渡す。二重に渡さないよう、待ちがあるときだけ、ここで渡す。
        if (wait !== null) errors.forEach((error) => deps.onError(error));
        return wait;
      },
      unsettled: {
        rereview: () => awaitsFixRereview(review.id, invalidRereview),
        handoff: () => {
          const runId = latestRunId();
          return (
            runId !== undefined && deps.findingFixes.handoffUndecided(runId)
          );
        },
        post: () =>
          deps.cleanReviews.postPending(
            review.id,
            deps.runs.listByWorkItem(review.id),
          ),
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

  // 依頼の中身によらず、タスクに付いた印で止めているもの。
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
    const { workItemId } = request;
    const finding = findingCauseOf(request);
    const labelUnverified = finding === "finding_label_unverified";
    return waitStopOf(
      present<PullRequestWaitCause>([
        accessCauseOf(workItemId),
        // 人が解く設定とラベルは、自動進行の切れより先に言う。
        labelUnverified ? undefined : finding,
        // ファクトリー全体の理由で止まっている間は、ラベルの確かめかレビューの扱いが済んでも始まらないので、先に言う。
        ...requestFactoryCausesOf(request),
        labelUnverified ? finding : undefined,
        isHeldByReview(request, origin, deps.reviewHold)
          ? "review_undecided"
          : undefined,
        overlapCauseOf(workItemId),
      ]),
    );
  };

  const askedWaitOf: PullRequestWaits["askedWaitOf"] = (workItemId, origin) =>
    waitStopOf(
      present<PullRequestWaitCause>([
        accessCauseOf(workItemId),
        // 更新は、動いている作業が終わった後に始まる。重なる作業が終わっても依頼は始まらないので、重なりより先に言う。
        ...factoryCausesOf(true),
        // レビューの指摘の扱いを待つ自動の依頼は、着手の候補に入らず、重なりの印が付かない。印は読まず、枠を使っている実行から、その場で決める。
        origin === undefined ? undefined : deps.overlapOf(origin),
      ]),
    );

  // PR のいちばん新しいレビューのタスク。なければ undefined。
  const latestReviewOf = (
    item: PullRequestItem,
    origin: Run | undefined,
  ): WorkItem | undefined =>
    origin === undefined || origin.prNumber === null
      ? undefined
      : deps.reviewLinks.reviewItemsOf(item, {
          repository: origin.repository,
          repositoryId: origin.repositoryId,
          prNumber: origin.prNumber,
        }).items[0];

  const ciFailureOf = (origin: Run | undefined) => {
    const repair = origin === undefined ? undefined : deps.ciRepair(origin.id);
    return repair === undefined ? null : ciRepairActor(repair);
  };

  // PR のタスクが待っているものと、それを決めた材料。待ちを決めないタスク(確認待ちでない、PR を作る流れでない)は null。
  const readOf = (
    item: PullRequestItem,
    readRuns: () => readonly Run[],
    invalidRereview: InvalidRereview,
  ) => {
    if (item.status !== "in_review" || !followsPullRequest(item.kind)) {
      return null;
    }
    const origin = latestImplementationRun(readRuns());
    const request = deps.changeRequests.findQueued(item.id);
    const review = latestReviewOf(item, origin);
    const wait = judgePullRequestWait({
      review:
        review === undefined ? null : reviewFactsOf(review, invalidRereview),
      changeRequest:
        request === undefined ? null : { stop: requestWaitOf(request, origin) },
      ciFailure: ciFailureOf(origin),
    });
    return { origin, review, request, wait };
  };

  const safely = <T>(read: () => T | null): T | null => {
    try {
      return read();
    } catch (error) {
      deps.onError(error);
      return null;
    }
  };

  return {
    waitOf: (item, runs) =>
      safely(() => readOf(item, () => runs, "skip")?.wait ?? null),
    factoryWaitOf: (item, runs) =>
      safely(() => {
        // 待ちを決めるのに読んだ記録が正しくなければ、修正依頼が並んでいても、人の出番に残す。読めないタスクを「進行中」に隠さないため。
        // 先に決まった待ちのために読まなかった記録は、確かめに行かない。正しくない行はひとりでに直らず、確かめると、進んでいる間も要対応に残り続けるため。待ちが終われば読むので、隠れたままにはならない。
        const read = readOf(item, runs, "throw");
        if (read === null) return null;
        const { origin, review, request, wait } = read;
        return factoryWaitOf(wait, {
          reviewNumber: review?.number ?? null,
          // 人が解かないと始まらない依頼があれば、待ちの動く側が人になり、ここには来ない。残った人の依頼は、GitHub のコメントの依頼も、使用率か利用の上限を待つ依頼も、ひとりでに始まる。
          heldByConflict: () =>
            origin !== undefined &&
            deps.conflicts.has(origin.id) &&
            !conflictAwaitsReview(deps, item.id, origin.id) &&
            !someEntryAnswers("isAskedByPerson", request?.entries ?? []),
        });
      }),
    reviewWaitOf: (item, origin) => {
      const review = latestReviewOf(item, origin);
      return judgePullRequestWait({
        review: review === undefined ? null : reviewFactsOf(review, "throw"),
        changeRequest: null,
        ciFailure: null,
      });
    },
    requestWaitOf,
    askedWaitOf,
  };
}
