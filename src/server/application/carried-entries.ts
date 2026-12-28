import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { IdGenerator } from "@/server/application/ports/id-generator";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { NewChangeRequestEntry } from "@/server/domain/change-request";
import { carriedEntriesOf } from "@/server/domain/comment-intake";
import { REQUEST_ENTRIES_MAX } from "@/server/domain/github-comment";

/**
 * 新しい依頼の先頭に持ち越す、前の依頼の GitHub のコメントと、レビューの指摘を返す。
 *
 * タスクの最近の修正の実行が、失敗したか中止された(終わりまで進まなかった)ときだけ、持ち越す。
 * その実行を始めた依頼の中身のうち、持ち越すもの(`isCarriedOver`)のすべてを、新しい ID で写す。答えを持つものも写す。
 * レビューの指摘は、出どころも写す。ファクトリーが最後に push した後のコミットを、レビューした版に持つ指摘は、写さない。最後に push したコミットが分からないときも、写さない。
 * 新しい中身は、答えを持たない。実行が一部だけ答えて失敗したときに、答えたコメントを失わないため。
 * 画面と CLI の「もう一度」も、GitHub のコメントの受け取りも、同じ中身をやり直せるようにするため。
 *
 * 持ち越すのは、その PR への一番新しい依頼が、その実行を始めた依頼のときだけである。取り下げた依頼を含む。
 * 失敗の後に、並んだ依頼が取り下げられていたなら、その依頼のコメントは、受け取り直さないと決めたものなので、持ち越さない。
 * 成功した実行の依頼と、実行を始めた依頼がないタスクは、何も持ち越さない。
 *
 * ファクトリーが並べた、衝突の解消(`auto_conflict`)か落ちた CI の修正(`auto_ci`)だけの依頼は、一番新しい依頼として数えず、飛ばす(`skippedForCarryOver`)。
 * その依頼は、自分では何も持ち越さず(`carryOver` が偽)、持ち越す中身を持たないので、数えると、前の失敗したコメントの依頼が見つからなくなる。
 * レビューの指摘だけの依頼は、飛ばさない。失敗したら、その指摘を持ち越す。
 * 受け取りは、依頼にしたコメントを、記録に残して二度と受け取らない(`CommentIntakeStore.receive`)ので、失ったコメントは戻らない。
 * 飛ばすのは、実行を始めたか、取り下げたか、並んでいるかによらない。人が中身を替えた依頼(`conflict`)と、コメントを足した依頼は、飛ばさない。
 *
 * @param deps 修正依頼と実行の保存先と、ID の ports。
 * @param workItemId タスクの ID。
 * @param originRunId 新しい依頼が結ぶ、PR を作った実行。別の PR の依頼は、持ち越さない。ファクトリーが最後に push したコミットも、この実行から引く。
 * @returns 持ち越す中身。依頼の中身の数の上限(`REQUEST_ENTRIES_MAX`)までで、並びは、前の依頼のまま。
 */
export function carriedEntries(
  deps: {
    readonly changeRequests: Pick<
      ChangeRequestRepository,
      "listMarksByPullRequest" | "findByRunId"
    >;
    readonly runs: Pick<RunRepository, "findById" | "lastPushedSha">;
    readonly idGenerator: IdGenerator;
  },
  workItemId: string,
  originRunId: string,
): NewChangeRequestEntry[] {
  // 新しい順に並ぶので、ファクトリーが並べた中身だけの依頼を飛ばした最初の印が、持ち越しの元を決める一番新しい依頼である。
  const newest = deps.changeRequests
    .listMarksByPullRequest(workItemId, originRunId)
    .find((mark) => !mark.skippedForCarryOver);
  if (newest === undefined || newest.runId === null) return [];
  const run = deps.runs.findById(newest.runId);
  if (run?.result !== "failed" && run?.result !== "canceled") return [];
  const previous = deps.changeRequests.findByRunId(newest.runId);
  if (previous === undefined) return [];
  // 持ち越す指摘は、ファクトリーが最後に push したコミットを、レビューした版に持つものだけにする。
  // その後に push していれば(衝突の自動の解消など)、指摘の場所と文は古い。残すと、人が頼んでいない依頼が、先頭の食い違い(`head_changed`)で失敗する。
  // 最後に push したコミットが分からなければ、どの指摘も古いものとして落とす。
  const head = deps.runs.lastPushedSha(originRunId);
  return carriedEntriesOf(previous)
    .filter(
      (entry) =>
        entry.finding == null || entry.finding.reviewedHeadSha === head,
    )
    .slice(0, REQUEST_ENTRIES_MAX)
    .map((entry) => ({ ...entry, id: deps.idGenerator.generate() }));
}
