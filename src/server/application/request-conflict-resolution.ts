import { carriedEntries } from "@/server/application/carried-entries";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { PullRequestConflicts } from "@/server/application/pull-request-conflicts";
import { queueEntry } from "@/server/application/queue-change-request";
import {
  asksToResolveConflict,
  type ChangeRequest,
  type ChangeRequestRefusal,
  CONFLICT_ENTRY_BODY,
  isAutoCiOnly,
  isFactoryEntryKind,
  judgeChangeRequest,
  someEntryAnswers,
} from "@/server/domain/change-request";
import { REQUEST_ENTRIES_MAX } from "@/server/domain/github-comment";

type RequestConflictResolutionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_found" }
  | {
      readonly ok: false;
      readonly reason: ChangeRequestRefusal | "not_conflicting";
    };

export type RequestConflictResolution = (
  workItemId: string,
) => RequestConflictResolutionResult;

/**
 * 確認待ちのタスクの PR の、既定のブランチとの衝突を、ファクトリーに解消してもらう依頼を出すユースケースを作る。
 *
 * 依頼の中身は、衝突の解消の依頼(`conflict`)の1件で、文は決まっている(`CONFLICT_ENTRY_BODY`)。
 * 修正依頼を出す操作(`createRequestChanges`)と同じに、並んでいる依頼があれば末尾に足し、なければ新しい依頼を作って、着手の確かめを促す。
 * 実行の準備が、既定のブランチを取り込み、衝突を解消させる(`docs/factory/pipeline.md` の「衝突の解消の準備」)。
 * 並べられるのは、PR を作った実行に、衝突の印が付いているときだけである。印は、PR の取り込みが GitHub を読んで付ける。
 * 並んでいる依頼が、人の中身を持ち、衝突の解消を含むときは、足さずに成功にする。文が決まっていて、2回頼む意味がないため。
 * ファクトリーが並べた衝突の解消の依頼(`auto_conflict`)があるときは、その中身を、人が頼んだ中身(`conflict`)に替える。2件目は足さない。人が頼んだ依頼になり、自動進行が切れていても始まる。
 * 替えるときは、新しく並べる人の依頼と同じ中身を持ち越して、その依頼の先頭に足す(`carriedEntries`)。ファクトリーが並べた依頼は何も持ち越さないので、そのまま人の依頼になると、前に失敗したコメントの依頼のコメントが、失われるため。
 * 実行を始めた依頼は、並んでいる依頼ではない。失敗して確認待ちに戻り、まだ衝突していれば、もう一度頼める。
 * 実行が動いている間は、タスクが確認待ちでないので、断る。
 * 確かめと書き込みの間に await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 *
 * @param deps タスク、実行、修正依頼の保存先と、衝突の印の置き場と、時刻と ID の ports、並べた後に着手の確かめを促す関数。
 * @returns タスクがないか消してあれば `not_found` を、受けられなければ `ChangeRequestRefusal` の理由を、衝突していなければ `not_conflicting` を、並べたか、もう並んでいれば成功を返す関数。
 */
export function createRequestConflictResolution(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<
    RunRepository,
    "listInReview" | "findById" | "lastPushedSha"
  >;
  readonly conflicts: Pick<PullRequestConflicts, "has">;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    | "add"
    | "appendToQueued"
    | "findQueued"
    | "convertQueuedAutoEntries"
    | "listMarksByPullRequest"
    | "findByRunId"
  >;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  /** 新しい依頼を並べた後に呼ぶ。着手の確かめを、次の間隔を待たずに始めるため。 */
  readonly onMayStart: () => void;
}): RequestConflictResolution {
  return (workItemId) => {
    const item = deps.workItems.findById(workItemId);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const refusal = judgeChangeRequest(item);
    if (!refusal.ok) return refusal;
    // 新しい順に並ぶので、タスクごとに最初の実行が、PR を作った実行である。
    const origin = deps.runs
      .listInReview()
      .find((run) => run.workItemId === workItemId);
    // 確認待ちなのに PR を作った実行がない行は、依頼の結び先がない。確認待ちでないものとして断る。
    if (origin === undefined) {
      return { ok: false, reason: "not_change_requestable" };
    }
    if (!deps.conflicts.has(origin.id)) {
      return { ok: false, reason: "not_conflicting" };
    }
    const queued = deps.changeRequests.findQueued(workItemId);
    // 自動進行によらず始まる中身を持つ依頼は、人が頼んだ依頼として、もう始まる。
    const queuedByHuman =
      queued !== undefined &&
      someEntryAnswers("startsWithoutAutoRun", queued.entries);
    // 人が頼んだ中身を持ち、衝突の解消を含む依頼は、もう始まる。
    if (
      queued !== undefined &&
      queuedByHuman &&
      asksToResolveConflict(queued.entries)
    ) {
      return { ok: true };
    }
    // ファクトリーが並べた依頼だけのときは、同じ文の中身を、もう1件足さず、その中身を、人が頼んだ中身に替える。人が頼んだ依頼になり、自動進行によらず始まる。
    // 新しく並べる人の依頼と同じに、前に失敗したコメントの依頼のコメントを、先頭に持ち越す。探すときは、ファクトリーが並べた依頼を飛ばす。
    // 足しただけでは促されないので、ここで促す。
    if (
      queued !== undefined &&
      queued.entries.some((entry) => isFactoryEntryKind(entry.kind)) &&
      deps.changeRequests.convertQueuedAutoEntries(
        workItemId,
        { kind: "conflict", body: CONFLICT_ENTRY_BODY },
        // 並んでいる依頼の今の中身の分を空けて、上限を超えないようにする。
        carriedEntries(deps, workItemId, origin.id).slice(
          0,
          Math.max(0, REQUEST_ENTRIES_MAX - queued.entries.length),
        ),
      )
    ) {
      deps.onMayStart();
      return { ok: true };
    }
    // 決まりに合うと分かってから、ID を使う。
    const queuedNow = queueEntry(
      deps,
      workItemId,
      origin.id,
      {
        id: deps.idGenerator.generate(),
        kind: "conflict",
        github: null,
        body: CONFLICT_ENTRY_BODY,
      },
      { carryOver: true },
    );
    // 人の中身を持たなかった依頼(GitHub のコメントだけの依頼)は、足した今から、自動進行によらず始まる。足しただけでは促されないので、ここで促す。
    if (queuedNow.ok && !queuedByHuman && waitedForPerson(queued)) {
      deps.onMayStart();
    }
    return queuedNow;
  };
}

// 人の中身を足すと、始まるようになる依頼か。
// 落ちた CI の修正だけの依頼に足したときは、`queueEntry` が促しているので、当てはまらない。
function waitedForPerson(
  queued: Pick<ChangeRequest, "entries"> | undefined,
): boolean {
  return queued !== undefined && !isAutoCiOnly(queued.entries);
}
