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
  asksToResolveConflict,
  isFindingOnly,
  yieldsToReview,
} from "@/server/domain/change-request";

/**
 * PR の衝突が、レビューの指摘の扱いか、その指摘の修正か、並べた自動の解消が始まるのを待つだけで、人が動かなくてよいかを答える。
 *
 * 真の間は、人の出番として知らせない。人の出番、一覧、詳細が、同じ答えを使う。
 * 指摘だけの依頼がこの PR に並んでいれば、その依頼が始まるかで決める。先頭は修正で動き、衝突が残れば、その後の PR の取り込みが、解消を並べるか人の出番にするかを決め直すため。設定かラベルのために始まらない依頼(`findingHoldOf`)のときは偽にする。
 * ファクトリーが並べた衝突の解消か、落ちた CI の修正だけの依頼がこの PR に並んでいれば、待つものとする。CI の修正の実行も、衝突の解消を載せて始まる。並んだ後は、PR の取り込みがレビューを待っている印(`awaitsReview`)を付けないので、印では決められないため。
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
      ? yieldsToReview(request?.entries ?? []) ||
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

/**
 * PR が衝突していて、人が動かないと解消されないかを答える。
 *
 * 人の出番(`pull_request_conflicting`)と、CI の失敗の見張りが、同じ答えを使う。衝突の解消を待つと言う間に、何も進まないことをなくすため。
 * 衝突の解消の依頼がこの PR に並んでいて、始まるとき(`queuedRequestWillStart`)と、`conflictAwaitsReview` が真のときは、偽にする。
 * 詳細の衝突の知らせは、並んだ依頼が、レビューの指摘の扱いを待つ間も始まらないと言うが、ここでは始まるものとして数える。扱いが決まれば、ひとりでに始まるか、指摘に差し替わるため。
 * 自動進行が切れているか、使用率が高いか、利用の上限か、リポジトリを使えない印があれば、人が頼んでいない依頼は、いつ始まるか分からないので、真にする。
 *
 * @param deps `conflictAwaitsReview` と同じ。
 * @param workItemId PR の作業項目の ID。
 * @param originRunId PR を作った実行の ID。
 */
export function conflictNeedsPerson(
  deps: Parameters<typeof conflictAwaitsReview>[0] & {
    readonly conflicts: Pick<PullRequestConflicts, "has">;
  },
  workItemId: string,
  originRunId: string,
): boolean {
  if (!deps.conflicts.has(originRunId)) return false;
  const queued = deps.changeRequests.findQueued(workItemId);
  const resolutionStarts =
    queued?.originRunId === originRunId &&
    asksToResolveConflict(queued.entries) &&
    queuedRequestWillStart({
      entries: queued.entries,
      automatedIdle: deps.automatedIdle(),
      accessBlocked: isAccessBlocked(deps.blocks.get(workItemId)),
    });
  return (
    !resolutionStarts && !conflictAwaitsReview(deps, workItemId, originRunId)
  );
}
