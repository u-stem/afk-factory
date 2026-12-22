import type { PullRequestConflicts } from "@/server/application/pull-request-conflicts";
import {
  isAccessBlocked,
  type StartBlocks,
} from "@/server/application/start-blocks";
import {
  type automatedWorkIdle,
  queuedRequestWillStart,
} from "@/server/application/start-conditions";

/**
 * PR の衝突が、レビューの指摘の扱いが決まれば、ファクトリーの自動の解消で解け始めるかを答える。
 *
 * 真の間は、人が動かなくてよいので、人の出番として知らせない。人の出番、一覧、詳細が、同じ答えを使う。
 * レビューを待っている印(`awaitsReview`)があっても、並べた依頼が始まらない間(自動進行が切れている、使用率が高い、利用の上限、リポジトリを使えない)は偽にする。
 * 決め方は、並んでいる依頼が始まるか(`queuedRequestWillStart`)と同じである。
 *
 * @param deps 衝突の印の置き場、着手できない印の置き場、人が頼んでいない作業を今は始められない理由。理由は、印があるときだけ読む。
 * @param workItemId PR の作業項目の ID。
 * @param originRunId PR を作った実行の ID。
 */
export function conflictAwaitsReview(
  deps: {
    readonly conflicts: Pick<PullRequestConflicts, "awaitsReview">;
    readonly blocks: Pick<StartBlocks, "get">;
    readonly automatedIdle: () => ReturnType<typeof automatedWorkIdle>;
  },
  workItemId: string,
  originRunId: string,
): boolean {
  return (
    deps.conflicts.awaitsReview(originRunId) &&
    queuedRequestWillStart({
      entries: [{ kind: "auto_conflict" }],
      automatedIdle: deps.automatedIdle(),
      accessBlocked: isAccessBlocked(deps.blocks.get(workItemId)),
    })
  );
}
