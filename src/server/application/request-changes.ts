import { carriedEntries } from "@/server/application/carried-entries";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  type ChangeRequestRefusal,
  judgeChangeRequest,
  validateChangeRequestContent,
} from "@/server/domain/change-request";
import { REQUEST_ENTRIES_MAX } from "@/server/domain/github-comment";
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
 * 並んでいる依頼があれば、その末尾に、打った文の中身(`screen`)を足す。実行を始めた依頼には、足さない。
 * 並んでいる依頼がなければ、新しい依頼を作る。前の修正の実行が、失敗したか中止されていれば、
 * その依頼の GitHub のコメントのすべてを、新しい依頼の先頭に持ち越す(`carriedEntries`)。
 * 新しい依頼を並べた後に、着手の確かめを促す。実行を始めるのは、着手の確かめである(`start-next-work-item.ts`)。
 * 枠が空いていれば、次の間隔を待たずに始める。
 * 依頼の中身は、画面で打った文の1件(`screen`)にする。種別は、入口の本文からは受け取らない。
 * 依頼は、PR を作った実行に結ぶ。同期の取り込み(`createSyncPullRequests`)と同じく、`listInReview` が返す、項目の最新の実行を使う。
 * 確かめと書き込みの間に await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 *
 * @param deps 作業項目、実行、修正依頼の保存先と、時刻と ID の ports、並べた後に着手の確かめを促す関数。
 * 並んでいる依頼の中身が、上限(`REQUEST_ENTRIES_MAX`)に達しているときは、足さずに `change_request_full` で断る。
 * 新しい依頼の中身は、持ち越した中身と打った中身を合わせて、上限を超えない。持ち越しは、打った中身の分を空けて切る。
 *
 * @returns 項目がないか消してあれば `not_found` を、内容が決まりに合わなければ `invalid` を、受けられなければ `ChangeRequestRefusal` の理由を、並べたら成功を返す関数。
 */
export function createRequestChanges(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "listInReview" | "findById">;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    "add" | "appendToQueued" | "listMarksByPullRequest" | "findByRunId"
  >;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  /** 新しい依頼を並べた後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
  readonly onMayStart: () => void;
}): RequestChanges {
  return (workItemId, input) => {
    const item = deps.workItems.findById(workItemId);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const content = validateChangeRequestContent(input.content);
    if (!content.ok) {
      return { ok: false, reason: "invalid", errors: content.errors };
    }
    const refusal = judgeChangeRequest(item);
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
    const typed = {
      id: deps.idGenerator.generate(),
      kind: "screen",
      github: null,
      body: content.value,
    } as const;
    // 並んでいる依頼があれば、足して終わる。確かめと書き込みは、保存先の1つのトランザクションで行う。
    // 並んでいる依頼の中身が上限なら、足せない。実行が始まって、新しい依頼を作れるようになるまで待ってもらう。
    const appended = deps.changeRequests.appendToQueued(
      workItemId,
      [typed],
      REQUEST_ENTRIES_MAX,
    );
    if (appended === "appended") return { ok: true };
    if (appended === "full")
      return { ok: false, reason: "change_request_full" };
    deps.changeRequests.add({
      id: deps.idGenerator.generate(),
      workItemId,
      originRunId: origin.id,
      // 持ち越した中身と打った中身を合わせて、上限を超えないようにする。
      entries: [
        ...carriedEntries(deps, workItemId, origin.id).slice(
          0,
          REQUEST_ENTRIES_MAX - 1,
        ),
        typed,
      ],
      requestedAt: deps.clock.now(),
    });
    deps.onMayStart();
    return { ok: true };
  };
}
