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
import type { automatedWorkIdle } from "@/server/application/start-conditions";
import { someEntryAnswers } from "@/server/domain/change-request";
import {
  type FindingEntryFacts,
  type FindingFixStatus,
  type FindingFixWait,
  type FixingState,
  judgeFindingFix,
  judgeFindingFixWait,
} from "@/server/domain/finding-fix-status";
import type { WorkItemStatus } from "@/server/domain/work-item";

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
        const judgement = judgeFindingFix(facts);
        if (judgement === null) return [];
        if (
          judgement.status === "fixing" &&
          deps.workItems.findById(workItemId) === undefined
        ) {
          return [];
        }
        return [{ index, workItemId, judgement }];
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

  // まだ渡していないレビューが、記録からは、待てば渡せるか。
  // 「PR のレビュー」が切れている間は、見張りの回が流れないので、待たない。下書きを送るか、未送信のレビューを片付けるのは人なので、待たない。
  const handoffPending = (runId: string): boolean => {
    const settings = deps.settings.get();
    if (!settings.pullRequestReview) return false;
    const candidate = deps.handoffs.findUndecided(runId);
    if (candidate === undefined) return false;
    if (
      candidate.post === "posted_draft" ||
      candidate.post === "waiting_pending_review"
    ) {
      return false;
    }
    return (
      handoffVerdictFromRecords(deps, candidate, settings)?.verdict.kind ===
      "wait"
    );
  };

  const waitOf: FindingFixProgress["waitOf"] = ({ id, status, runId }) => {
    if (status !== "reported" || runId === null) return null;
    const handedOff =
      deps.handoffs.findByRunId(runId)?.outcome === "handed_off";
    const settings = deps.settings.get();
    const fixing = handedOff ? judgementsOf(runId) : [];
    // 元の項目が消えていれば、修正も再レビューも進まない。
    const originGone =
      handedOff &&
      deps.entries
        .listByReviewRun(runId)
        .some(
          (record) => deps.workItems.findById(record.workItemId) === undefined,
        );
    if (originGone) return null;
    return judgeFindingFixWait({
      handedOff,
      handoffPending: !handedOff && handoffPending(runId),
      fixing: fixing.flatMap(({ workItemId, judgement }): FixingState[] => {
        if (judgement.status !== "fixing") return [];
        return [
          judgement.phase === "running" ? "running" : queuedState(workItemId),
        ];
      }),
      rereviewPending:
        handedOff &&
        settings.reviewFindingFix &&
        settings.pullRequestReview &&
        deps.fixRereviews.listByWorkItem(id).get(runId)?.kind === "pending",
    });
  };

  return {
    findingsOf: (reviewRunId) =>
      judgementsOf(reviewRunId).map(({ index, judgement }): FindingFixView =>
        judgement.status === "declined" || judgement.status === "answered"
          ? { index, status: judgement.status, reply: judgement.reply }
          : { index, status: judgement.status },
      ),

    waitOf: (review) => {
      try {
        return waitOf(review);
      } catch (error) {
        deps.onError(error);
        return null;
      }
    },
  };
}
