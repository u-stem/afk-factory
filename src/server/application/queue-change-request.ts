import { carriedEntries } from "@/server/application/carried-entries";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { NewChangeRequestEntry } from "@/server/domain/change-request";
import { REQUEST_ENTRIES_MAX } from "@/server/domain/github-comment";

/**
 * 中身を1件、確認待ちの項目の修正依頼に並べる。人が頼んだ中身と、ファクトリーが自分で並べる中身(`auto_conflict`)の、どちらも並べる。
 *
 * 並んでいる依頼があれば、その末尾に足す。実行を始めた依頼には、足さない。
 * 並んでいる依頼がなければ、新しい依頼を作る。
 * 人が頼んだ中身(`carryOver` が真)のときは、前の修正の実行が、失敗したか中止されていれば、
 * その依頼の GitHub のコメントと、レビューの指摘を、新しい依頼の先頭に持ち越す(`carriedEntries`)。
 * ファクトリーが自分で並べる中身(`carryOver` が偽)は、何も持ち越さない。人が頼んでいない作業で、失敗したコメントの依頼を、人の目の前に出さずにやり直さないため。
 * 新しい依頼を並べた後に、着手の確かめを促す。実行を始めるのは、着手の確かめである(`start-next-work-item.ts`)。
 * 確かめと書き込みの間に await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 *
 * @param deps 修正依頼と実行の保存先と、時刻と ID の ports、並べた後に着手の確かめを促す関数。
 * @param workItemId 作業項目の ID。
 * @param originRunId PR を作った実行の ID。新しい依頼が結ぶ。
 * @param entry 並べる中身。人が今頼んだ種別(`screen`、`conflict`)か、ファクトリーが並べる衝突の解消(`auto_conflict`)であること。
 * @param options `carryOver` は、新しい依頼に、前の依頼の GitHub のコメントとレビューの指摘を持ち越すか。
 * @returns 並べたら `{ ok: true }`。並んでいる依頼の中身が上限(`REQUEST_ENTRIES_MAX`)に達していれば、足さずに `change_request_full`。
 */
export function queueEntry(
  deps: {
    readonly runs: Pick<RunRepository, "findById" | "lastPushedSha">;
    readonly changeRequests: Pick<
      ChangeRequestRepository,
      "add" | "appendToQueued" | "listMarksByPullRequest" | "findByRunId"
    >;
    readonly clock: Clock;
    readonly idGenerator: IdGenerator;
    readonly onMayStart: () => void;
  },
  workItemId: string,
  originRunId: string,
  entry: NewChangeRequestEntry,
  options: { readonly carryOver: boolean },
):
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "change_request_full" } {
  // 並んでいる依頼があれば、足して終わる。確かめと書き込みは、保存先の1つのトランザクションで行う。
  // 並んでいる依頼の中身が上限なら、足せない。実行が始まって、新しい依頼を作れるようになるまで待ってもらう。
  const appended = deps.changeRequests.appendToQueued(
    workItemId,
    [entry],
    REQUEST_ENTRIES_MAX,
  );
  if (appended === "appended") return { ok: true };
  if (appended === "full") return { ok: false, reason: "change_request_full" };
  deps.changeRequests.add({
    id: deps.idGenerator.generate(),
    workItemId,
    originRunId,
    // 持ち越した中身と今の中身を合わせて、上限を超えないようにする。
    entries: [
      ...(options.carryOver
        ? carriedEntries(deps, workItemId, originRunId).slice(
            0,
            REQUEST_ENTRIES_MAX - 1,
          )
        : []),
      entry,
    ],
    requestedAt: deps.clock.now(),
  });
  deps.onMayStart();
  return { ok: true };
}
