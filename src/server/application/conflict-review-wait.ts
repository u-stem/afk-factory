import {
  type FindingFixSwitches,
  findingHoldOf,
} from "@/server/application/finding-fix-hold";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { PullRequestConflicts } from "@/server/application/pull-request-conflicts";
import {
  isAccessBlocked,
  type StartBlocks,
} from "@/server/application/start-blocks";
import {
  type automatedWorkIdle,
  queuedRequestWillStart,
} from "@/server/application/start-conditions";
import {
  isAutoConflictOnly,
  isFindingOnly,
} from "@/server/domain/change-request";

/**
 * PR の衝突が、レビューの指摘の扱いか、その指摘の修正か、並べた自動の解消が始まるのを待つだけで、人が動かなくてよいかを答える。
 *
 * 真の間は、人の出番として知らせない。人の出番、一覧、詳細が、同じ答えを使う。
 * 指摘だけの依頼がこの PR に並んでいれば、その依頼が始まるかで決める。先頭は修正で動き、衝突が残れば、その後の PR の取り込みが、解消を並べるか人の出番にするかを決め直すため。設定かラベルのために始まらない依頼(`findingHoldOf`)のときは偽にする。
 * ファクトリーが並べた衝突の解消だけの依頼がこの PR に並んでいれば、待つものとする。並んだ後は、PR の取り込みがレビューを待っている印(`awaitsReview`)を付けないので、印では決められないため。
 * ほかのときは、レビューを待っている印で決める。
 * 印か、並べた衝突の解消の依頼があっても、ファクトリーが並べた依頼が始まらない間(自動進行が切れている、使用率が高い、利用の上限、リポジトリを使えない)は偽にする。
 * 決め方は、並んでいる依頼が始まるか(`queuedRequestWillStart`)と同じである。
 *
 * @param deps 衝突の印の置き場、並んでいる依頼の保存先、設定、依頼のラベルの確かめ、着手できない印の置き場、人が頼んでいない作業を今は始められない理由。理由は、要るときだけ読む。
 * @param workItemId PR の作業項目の ID。
 * @param originRunId PR を作った実行の ID。
 */
export function conflictAwaitsReview(
  deps: {
    readonly conflicts: Pick<PullRequestConflicts, "awaitsReview">;
    readonly changeRequests: Pick<ChangeRequestRepository, "findQueued">;
    readonly settings: Pick<FactorySettingsRepository, "get">;
    readonly findingHolds: FindingFixSwitches["findingHolds"];
    readonly blocks: Pick<StartBlocks, "get">;
    readonly automatedIdle: () => ReturnType<typeof automatedWorkIdle>;
  },
  workItemId: string,
  originRunId: string,
): boolean {
  const queued = deps.changeRequests.findQueued(workItemId);
  const request = queued?.originRunId === originRunId ? queued : undefined;
  const fix =
    request !== undefined && isFindingOnly(request.entries)
      ? request
      : undefined;
  const waits =
    fix === undefined
      ? isAutoConflictOnly(request?.entries ?? []) ||
        deps.conflicts.awaitsReview(originRunId)
      : findingHoldOf(fix, {
          settings: deps.settings.get(),
          findingHolds: deps.findingHolds,
        }) === null;
  return (
    waits &&
    queuedRequestWillStart({
      entries: fix?.entries ?? [{ kind: "auto_conflict" }],
      automatedIdle: deps.automatedIdle(),
      accessBlocked: isAccessBlocked(deps.blocks.get(workItemId)),
    })
  );
}
