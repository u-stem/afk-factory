import type { Clock } from "@/server/application/ports/clock";
import type { PostMergeWatchStore } from "@/server/application/ports/post-merge-watch-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { PostMergeProblem } from "@/server/domain/post-merge";

type AcknowledgePostMergeProblemResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

export type AcknowledgePostMergeProblem = (
  id: string,
  input: { readonly seen: PostMergeProblem },
) => AcknowledgePostMergeProblemResult;

/**
 * マージの後の問題(CI の失敗と revert)を、人が確認済みにするユースケースを作る。
 *
 * 人が見た問題(`seen`)を受け取る。今の問題と同じときだけ、確認済みにする(`PostMergeWatchStore.markProblemSeen`)。
 * 見た後に別の問題が増えていたときは、確認済みにせず、知らせを残す。画面を開いてから後に見つけた問題を、見ないまま消さないためである。
 * 知らせている問題がなければ、何も変えずに成功を返す。
 * 作業項目も、PR も、書き換えない。
 *
 * @param deps 作業項目の保存先と、マージの後の見張りの保存先と、時計。
 * @returns 項目がなければ `not_found` を、確認済みにしたか、知らせがなければ成功を返す関数。
 */
export function createAcknowledgePostMergeProblem(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly store: Pick<PostMergeWatchStore, "markProblemSeen">;
  readonly clock: Clock;
}): AcknowledgePostMergeProblem {
  return (id, input) => {
    if (deps.workItems.findById(id) === undefined) {
      return { ok: false, reason: "not_found" };
    }
    deps.store.markProblemSeen(id, input.seen, deps.clock.now());
    return { ok: true };
  };
}
