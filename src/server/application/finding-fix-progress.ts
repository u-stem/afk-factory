import { findingHoldOf } from "@/server/application/finding-fix-hold";
import type { FindingFixHolds } from "@/server/application/finding-fix-holds";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FindingFixStore } from "@/server/application/ports/finding-fix-store";
import type { FixRereviewStore } from "@/server/application/ports/fix-rereview-store";
import type { ReviewHandoffStore } from "@/server/application/ports/review-handoff-store";
import type { automatedWorkIdle } from "@/server/application/start-conditions";
import { someEntryAnswers } from "@/server/domain/change-request";
import {
  type FindingEntryFacts,
  type FindingFixStatus,
  type FindingFixWait,
  judgeFindingFix,
  judgeFindingFixWait,
} from "@/server/domain/finding-fix-status";
import type { WorkItemStatus } from "@/server/domain/work-item";

/** レビューの結果の指摘1件の、直し方の状態。 */
export type FindingFixView = {
  /** レビュー報告の中での指摘の位置。0 から数える。 */
  readonly index: number;
  readonly status: FindingFixStatus;
  /** 見送ったときだけ、修正の実行が書いた理由。ほかは null。 */
  readonly reason: string | null;
};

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
 * 画面の指摘の横の印と、人の出番から外す判断が、この1つの読みを使う。状態は保存せず、読むたびに記録から決める。
 *
 * @param deps 依頼の中身を読む保存先と、指摘を渡す判断と、修正の後の再レビューの判断と、並んでいる依頼と、設定と、ラベルの確かめの記憶。
 *   `automatedIdle` は、人が頼んでいない作業を今は始められない理由(`automatedWorkIdle`)。
 * @returns 指摘ごとの状態と、待ちを返す関数の組。
 */
export function createFindingFixProgress(deps: {
  readonly entries: Pick<FindingFixStore, "listByReviewRun">;
  readonly handoffs: Pick<ReviewHandoffStore, "findByRunId">;
  readonly fixRereviews: Pick<FixRereviewStore, "listByWorkItem">;
  readonly changeRequests: Pick<ChangeRequestRepository, "findQueued">;
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly findingHolds: Pick<FindingFixHolds, "labelOf">;
  readonly automatedIdle: () => ReturnType<typeof automatedWorkIdle>;
}): FindingFixProgress {
  // 指摘の位置ごとに、その指摘を運んだ中身を集めて、状態を決める。位置の順に返す。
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
        return judgement === null ? [] : [{ index, workItemId, judgement }];
      });
  };

  // 並んでいる依頼が、人が何かしないと始まらないか。設定とラベルと、切れた自動進行である。
  const heldByPerson = (workItemId: string): boolean => {
    const request = deps.changeRequests.findQueued(workItemId);
    if (request === undefined) return false;
    if (findingHoldOf(request, { ...deps, settings: deps.settings.get() })) {
      return true;
    }
    return (
      deps.automatedIdle() === "auto_run_off" &&
      !someEntryAnswers("startsWithoutAutoRun", request.entries)
    );
  };

  return {
    findingsOf: (reviewRunId) =>
      judgementsOf(reviewRunId).map(({ index, judgement }) => ({
        index,
        status: judgement.status,
        reason: judgement.status === "declined" ? judgement.reason : null,
      })),

    waitOf: ({ id, status, runId }) => {
      if (status !== "reported" || runId === null) return null;
      const handedOff =
        deps.handoffs.findByRunId(runId)?.outcome === "handed_off";
      if (!handedOff) return null;
      const settings = deps.settings.get();
      return judgeFindingFixWait({
        handedOff,
        fixing: judgementsOf(runId).flatMap(({ workItemId, judgement }) => {
          if (judgement.status !== "fixing") return [];
          if (judgement.phase === "running") return ["running" as const];
          return [
            heldByPerson(workItemId) ? ("held" as const) : ("queued" as const),
          ];
        }),
        rereviewPending:
          settings.reviewFindingFix &&
          settings.pullRequestReview &&
          deps.fixRereviews.listByWorkItem(id).get(runId)?.kind === "pending",
      });
    },
  };
}
