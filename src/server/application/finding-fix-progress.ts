import type { FactoryStop } from "@/server/application/factory-stops";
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
import type { ReviewOriginResolver } from "@/server/application/resolve-review-origin";
import { someEntryAnswers } from "@/server/domain/change-request";
import {
  type FindingEntryFacts,
  type FindingFixStatus,
  type FindingFixWait,
  type FixingState,
  judgeFindingFixOfOrigin,
  judgeFindingFixWait,
} from "@/server/domain/finding-fix-status";
import type { WorkItem, WorkItemStatus } from "@/server/domain/work-item";

// 一覧の行が、待っている相手として出す、元のタスクの ID と番号。
function linkOf(item: WorkItem): NonNullable<FindingFixWaiting["origin"]> {
  return { id: item.id, number: item.number };
}

// 待ちごとの、その待ちを決めた依頼の状態。依頼の状態から決まらない待ちは持たない。
const FIXING_STATE_OF_WAIT: Partial<Record<FindingFixWait, FixingState>> = {
  fix_queued: "queued",
  fix_update_hold: "update_hold",
  fix_update_pending: "update_pending",
  fix_usage_threshold: "usage_threshold",
  fix_usage_limit: "usage_limit",
  fix_running: "running",
};

// 新しい作業を始めない、ファクトリー全体の理由ごとの、並んでいる依頼の状態。
// 自動進行の切れは人が解くので `held`、枠を待つだけの `busy` は `queued` にする。理由を足したときの漏れは、型が断る。
const FIXING_STATE_OF_STOP: Readonly<Record<FactoryStop, FixingState>> = {
  usage_limited: "usage_limit",
  usage_threshold: "usage_threshold",
  held: "update_hold",
  auto_run_off: "held",
  update_pending: "update_pending",
  busy: "queued",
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
   * 確認待ちのレビューのタスクが、指摘の修正かその後の再レビューを待っているかを返す。
   *
   * 待っている間は、人の出番ではない。人の出番の一覧、タスクの一覧、通知は、この答えで決める。
   * 人が解かないと始まらない依頼(設定が切れている、ラベルを確かめられない、自動進行が切れている)だけが残っているときは、待っていない。
   *
   * @param review レビューのタスク。`runId` は、結果のタブが出す、いちばん新しい実行。実行がなければ null。
   * @returns 待っているもの。確認待ちでないとき、渡していないとき、決着したときは null。
   */
  readonly waitOf: (review: {
    readonly id: string;
    readonly status: WorkItemStatus;
    readonly runId: string | null;
  }) => FindingFixWait | null;
  /**
   * `waitOf` と同じ待ちを返すが、記録の値が正しくないときの例外を受けない。
   *
   * PR の待ち(`PullRequestWaits`)が使う。例外を「待っていない」に変えると、続く材料を見て、読めないタスクを別の待ちと言いうるため。
   *
   * @param review レビューのタスク。`waitOf` と同じ。
   * @param onInvalidRereview この実行の再レビューの判断の行が正しくないときに、例外を渡す関数。戻れば、その判断を待っていないとして続ける。省くと、投げる。
   * @returns 待っているもの。`waitOf` と同じ。
   */
  readonly readWaitOf: (
    review: Parameters<FindingFixProgress["waitOf"]>[0],
    onInvalidRereview?: (error: Error) => void,
  ) => FindingFixWait | null;
  /**
   * `waitOf` と同じ待ちに、待っている相手の元のタスクを添えて返す。
   *
   * 一覧の行が、どのタスクを待っているかを出すのに使う。
   *
   * @param review レビューのタスク。`waitOf` と同じ。
   * @returns 待っているものと、相手のタスク。待っていなければ null。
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
   * 確かめられる PR の判定と、PR のタスクを人の出番から外す判断(`PullRequestWaits.factoryWaitOf`)に使う。レビューのタスク自身の人の出番の判断には使わない。
   * 記録から断ると決まるとき、「PR のレビュー」が切れているとき、人が片づける投稿(下書き、未送信のレビュー)があるときは、待たない。
   * 記録の値が正しくないときの例外は、受けない。呼ぶ側(`PullRequestWaits`)が受ける。
   *
   * @param reviewRunId レビューのタスクの、いちばん新しい実行の ID。
   */
  readonly handoffUndecided: (reviewRunId: string) => boolean;
};

/**
 * 待っているものと、待っている相手の元のタスク。
 *
 * `origin` は、指摘を渡す先か、修正を進めるタスクである。
 * 渡すのを待つときは、渡す判断が選ぶ元のタスクを、修正を待つときは、修正の依頼を持つタスクを言う。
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
 * 元のタスクを削除した後は、並んだままの依頼は、始まらない(`start-next-work-item.ts` は、消えたタスクの依頼を選ばない)。「修正中」とも、待っているとも言わない。
 * 待ちを決める間に、記録の値が正しくなくて例外が出たら、そのタスクは待っていないとして、人の出番に残す。例外は `onError` に渡す。一覧と状態の読み出し全体を、1行の誤りで止めないため。
 *
 * @param deps 依頼の中身を読む保存先と、指摘を渡す判断と、修正の後の再レビューの判断と、並んでいる依頼と、タスクと、設定と、ラベルの確かめの記憶。
 *   `factoryStops` は、新しい作業を始めない、ファクトリー全体の理由(`factoryStopsOf`)。引数は、人が頼んだ作業か。
 *   `origins`、`pullRequests`、`runs`、`clock` は、指摘を渡す判断を、記録だけから決める(`handoffVerdictFromRecords`)のに使う。
 * @returns 指摘ごとの状態と、待ちを返す関数の組。
 */
export function createFindingFixProgress(deps: {
  readonly entries: Pick<FindingFixStore, "listByReviewRun">;
  readonly handoffs: Pick<ReviewHandoffStore, "findByRunId" | "findUndecided">;
  readonly fixRereviews: Pick<FixRereviewStore, "listByWorkItem">;
  readonly changeRequests: Pick<ChangeRequestRepository, "findQueued">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly pullRequests: Pick<PullRequestIntakeStore, "findByWorkItem">;
  readonly origins: Pick<ReviewOriginResolver, "originForHandoff">;
  readonly runs: Pick<RunRepository, "lastPushedSha">;
  readonly clock: Clock;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly findingHolds: Pick<FindingFixHolds, "labelOf">;
  readonly factoryStops: (humanWork: boolean) => readonly FactoryStop[];
  readonly onError: (error: unknown) => void;
}): FindingFixProgress {
  // 指摘の位置ごとに、その指摘を運んだ中身を集めて、状態を決める。位置の順に返す。
  // 元のタスクが消えていれば、依頼は始まらないので、「修正中」の指摘は、状態を言わない。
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

  // 並んでいる依頼が、今は始まらない理由。人が解かないと始まらない(設定とラベルと、切れた自動進行)か、待てば始まる(更新と、使用率と、利用の上限)か、始まる。
  const queuedState = (workItemId: string): FixingState => {
    const request = deps.changeRequests.findQueued(workItemId);
    if (request === undefined) return "queued";
    if (findingHoldOf(request, { ...deps, settings: deps.settings.get() })) {
      return "held";
    }
    // 人が今頼んだ中身を持つ依頼は、自動進行にも使用率にもよらず始まる(利用の上限と更新は、すべての依頼を止める)。
    const human = someEntryAnswers("startsWithoutAutoRun", request.entries);
    const states = deps
      .factoryStops(human)
      .map((stop) => FIXING_STATE_OF_STOP[stop]);
    // 人が解くものを先に言う(`waitStopOf` と同じ)。
    return states.includes("held") ? "held" : (states[0] ?? "queued");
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

  // まだ渡していないレビューが、記録からは、待てば渡せるか。待てば渡せるときは、渡す先の元のタスクを返す。
  const handoffPending = (
    runId: string,
  ): { readonly origin: FindingFixWaiting["origin"] } | null => {
    const decision = undecidedHandoff(runId);
    // 元のタスクがなければ、判断は渡さないと断る(`judgeHandoffFromRecords`)ので、元のタスクのないまま待つことはない。null の比較は、型を絞るためだけに置く。
    if (decision?.verdict.kind !== "wait" || decision.origin === null) {
      return null;
    }
    return { origin: linkOf(decision.origin.item) };
  };

  const waitingOf = (
    { id, status, runId }: Parameters<FindingFixProgress["waitingOf"]>[0],
    onInvalidRereview: (error: Error) => void = (error) => {
      throw error;
    },
  ): FindingFixWaiting | null => {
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
    // 元のタスクが消えていれば、修正も再レビューも進まない。
    const originGone = deps.entries
      .listByReviewRun(runId)
      .some(
        (record) => deps.workItems.findById(record.workItemId) === undefined,
      );
    if (originGone) return null;
    const fixing = judgementsOf(runId).flatMap(({ workItemId, judgement }) => {
      // 元のタスクが1つでも消えていれば、上で返すので、ここでタスクがないことはない。undefined の比較は、型を絞るためだけに置く。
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
    if (rereview?.kind === "invalid") onInvalidRereview(rereview.error);
    const wait = judgeFindingFixWait({
      handedOff,
      handoffPending: false,
      fixing: fixing.map(({ state }) => state),
      rereviewPending: rereview?.kind === "pending",
    });
    if (wait === null) return null;
    // 待ちを決めた状態の依頼を持つタスクを、相手にする。再レビューの待ちは、相手を言わない。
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

  return {
    findingsOf: (reviewRunId) =>
      judgementsOf(reviewRunId).map(({ index, judgement }): FindingFixView =>
        judgement.status === "declined" || judgement.status === "answered"
          ? { index, status: judgement.status, reply: judgement.reply }
          : { index, status: judgement.status },
      ),

    waitOf: (review) => safely(review)?.wait ?? null,
    readWaitOf: (review, onInvalidRereview) =>
      waitingOf(review, onInvalidRereview)?.wait ?? null,
    waitingOf: safely,
    handoffUndecided: (reviewRunId) => {
      const decision = undecidedHandoff(reviewRunId);
      return decision !== undefined && decision.verdict.kind !== "refuse";
    },
  };
}
