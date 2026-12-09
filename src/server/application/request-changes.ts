import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  type ChangeRequestRefusal,
  HUMAN_CHANGE_REQUEST_SOURCE,
  judgeChangeRequest,
  validateChangeRequestContent,
} from "@/server/domain/change-request";
import type { FieldError } from "@/server/domain/validation";

type RequestChangesResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" }
  | {
      readonly ok: false;
      readonly reason: "invalid";
      readonly errors: readonly FieldError[];
    }
  | { readonly ok: false; readonly reason: ChangeRequestRefusal };

export type RequestChanges = (
  workItemId: string,
  input: { readonly content: string },
) => RequestChangesResult;

/**
 * 確認待ちの作業項目に、人の修正依頼を出すユースケースを作る。
 *
 * 依頼を並べるだけで、実行は始めない。
 * 出どころは、いつも人(`human`)にする。入口の本文からは受け取らない。
 * 依頼は、PR を作った実行に結ぶ。同期の取り込み(`createSyncPullRequests`)と同じく、`listInReview` が返す、項目の最新の実行を使う。
 * 確かめと書き込みの間に await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 *
 * @param deps 作業項目、実行、修正依頼の保存先と、時刻と ID の ports。
 * @returns 項目がないか消してあれば `not_found` を、内容が決まりに合わなければ `invalid` を、受けられなければ `ChangeRequestRefusal` の理由を、並べたら成功を返す関数。
 */
export function createRequestChanges(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "listInReview">;
  readonly changeRequests: Pick<ChangeRequestRepository, "add" | "findQueued">;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
}): RequestChanges {
  return (workItemId, input) => {
    const item = deps.workItems.findById(workItemId);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const content = validateChangeRequestContent(input.content);
    if (!content.ok) {
      return { ok: false, reason: "invalid", errors: content.errors };
    }
    const refusal = judgeChangeRequest(
      item,
      deps.changeRequests.findQueued(workItemId) !== undefined,
    );
    if (!refusal.ok) return refusal;
    // 新しい順に並ぶので、項目ごとに最初の実行が、PR を作った実行である。
    const origin = deps.runs
      .listInReview()
      .find((run) => run.workItemId === workItemId);
    // 確認待ちなのに PR を作った実行がない行は、依頼の結び先がない。確認待ちでないものとして断る。
    if (origin === undefined) {
      return { ok: false, reason: "not_change_requestable" };
    }
    // 決まりに合うと分かってから、ID と時刻を使う。
    deps.changeRequests.add({
      id: deps.idGenerator.generate(),
      workItemId,
      originRunId: origin.id,
      source: HUMAN_CHANGE_REQUEST_SOURCE,
      content: content.value,
      requestedAt: deps.clock.now(),
    });
    return { ok: true };
  };
}
