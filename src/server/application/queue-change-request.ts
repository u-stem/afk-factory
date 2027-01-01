import { carriedEntries } from "@/server/application/carried-entries";
import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { Clock } from "@/server/application/ports/clock";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { RunRepository } from "@/server/application/ports/run-repository";
import {
  isAutoCiOnly,
  type NewChangeRequestEntry,
} from "@/server/domain/change-request";
import { REQUEST_ENTRIES_MAX } from "@/server/domain/github-comment";

/**
 * 中身を1件、確認待ちのタスクの修正依頼に並べる。人と、MCP の入口が頼んだ中身と、ファクトリーが自分で並べる中身(`auto_conflict`)の、どれも並べる。
 *
 * 並んでいる依頼があれば、その末尾に足す。実行を始めた依頼には、足さない。
 * 並んでいる依頼がなければ、新しい依頼を作る。
 * 人か MCP の入口が頼んだ中身(`carryOver` が真)のときは、前の修正の実行が、失敗したか中止されていれば、
 * その依頼の GitHub のコメントと、レビューの指摘を、新しい依頼の先頭に持ち越す(`carriedEntries`)。
 * ファクトリーが並べた、落ちた CI の修正だけの依頼に足すときも、同じに持ち越す。その依頼は何も持ち越していないので、そのまま足すと、前に失敗したコメントが失われるため。自動進行が切れていても始まるようになるので、着手の確かめも促す。
 * ファクトリーが自分で並べる中身(`carryOver` が偽)は、何も持ち越さない。人が頼んでいない作業で、失敗したコメントの依頼を、人の目の前に出さずにやり直さないため。
 * 新しい依頼を並べた後に、着手の確かめを促す。実行を始めるのは、着手の確かめである(`start-next-work-item.ts`)。
 * 確かめと書き込みの間に await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 *
 * @param deps 修正依頼と実行の保存先と、時刻と ID の ports、並べた後に着手の確かめを促す関数。
 * @param workItemId タスクの ID。
 * @param originRunId PR を作った実行の ID。新しい依頼が結ぶ。
 * @param entry 並べる中身。人が今頼んだ種別(`screen`、`conflict`)か、MCP の入口からの種別(`delegated`、`delegated_conflict`)か、ファクトリーが並べる衝突の解消(`auto_conflict`)であること。
 * @param options `carryOver` は、新しい依頼に、前の依頼の GitHub のコメントとレビューの指摘を持ち越すか。
 * @returns 並べたら `{ ok: true }`。並んでいる依頼の中身が上限(`REQUEST_ENTRIES_MAX`)に達していれば、足さずに `change_request_full`。
 */
export function queueEntry(
  deps: {
    readonly runs: Pick<RunRepository, "findById" | "lastPushedSha">;
    readonly changeRequests: Pick<
      ChangeRequestRepository,
      | "add"
      | "appendToQueued"
      | "findQueued"
      | "listMarksByPullRequest"
      | "findByRunId"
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
  // 新しい依頼と、CI の修正だけの依頼の先頭に置く、前の依頼の中身。今の中身の分を空けて、上限を超えないようにする。
  const carriedInto = (existing: number) =>
    options.carryOver
      ? carriedEntries(deps, workItemId, originRunId).slice(
          0,
          Math.max(0, REQUEST_ENTRIES_MAX - existing - 1),
        )
      : [];
  const queued = deps.changeRequests.findQueued(workItemId);
  const joinsCiFix =
    options.carryOver && queued !== undefined && isAutoCiOnly(queued.entries);
  // 並んでいる依頼があれば、足して終わる。確かめと書き込みは、保存先の1つのトランザクションで行う。
  // 並んでいる依頼の中身が上限なら、足せない。実行が始まって、新しい依頼を作れるようになるまで待ってもらう。
  const appended = deps.changeRequests.appendToQueued(
    workItemId,
    joinsCiFix ? [...carriedInto(queued.entries.length), entry] : [entry],
    REQUEST_ENTRIES_MAX,
  );
  if (appended === "appended") {
    if (joinsCiFix) deps.onMayStart();
    return { ok: true };
  }
  if (appended === "full") return { ok: false, reason: "change_request_full" };
  deps.changeRequests.add({
    id: deps.idGenerator.generate(),
    workItemId,
    originRunId,
    entries: [...carriedInto(0), entry],
    requestedAt: deps.clock.now(),
  });
  deps.onMayStart();
  return { ok: true };
}
