import {
  type ClosingDeps,
  closingTarget,
} from "@/server/application/commit-closing-references";
import type { Clock } from "@/server/application/ports/clock";
import type { IssueClosureStore } from "@/server/application/ports/issue-closure-store";
import type {
  IssueLeftoverStore,
  IssueLeftoverTarget,
} from "@/server/application/ports/issue-leftover-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { factoryClosedIssue } from "@/server/domain/closing-reference";
import {
  issueLeftoverStateOf,
  type LeftoverIssueAction,
} from "@/server/domain/issue-leftover";

type DecideLeftoverIssueResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        "not_found" | "issue_not_decidable" | "issue_in_other_repository";
    };

export type DecideLeftoverIssue = (
  id: string,
  action: LeftoverIssueAction,
) => DecideLeftoverIssueResult;

/**
 * マージの後に残った元の Issue を、人が閉じるか残すかを選ぶユースケースを作る。
 *
 * 選べるのは、残っていることの知らせが出ていて、閉じる予定が進んでいないときだけである(`issueLeftoverStateOf`)。
 * - 閉じる(`close`): 閉じる予定を足すか、あきらめた予定を入れ直し、見張りの回をすぐ流すよう頼む(`onMayClose`)。GitHub に書くのは `close-issues.ts` だけなので、ここでは閉じない
 * - 残す(`keep`): 残すと決めたことを記録する。以後は、確かめず、知らせない。PR と違うリポジトリの Issue でも選べる
 * PR と違うリポジトリの Issue は、閉じない。PR の本文に閉じる行を足すかと同じ決まりで見分ける(`closingTarget` と `factoryClosedIssue`)。
 * 読むことから書くことまで、await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 *
 * @param deps 作業項目、知らせ、閉じる予定の保存先、元の Issue とリポジトリを読む保存先、時刻の ports、見張りの回をすぐ流すよう頼む関数。
 * @returns 項目がなければ `not_found` を、選べる知らせがなければ `issue_not_decidable` を、閉じられないリポジトリなら `issue_in_other_repository` を、受けたら成功を返す関数。
 */
export function createDecideLeftoverIssue(
  deps: {
    readonly workItems: Pick<WorkItemRepository, "findById">;
    readonly leftovers: Pick<IssueLeftoverStore, "findTarget" | "keep">;
    readonly closures: Pick<IssueClosureStore, "request">;
    readonly clock: Clock;
    readonly onMayClose: () => void;
  } & Pick<ClosingDeps, "issues" | "splits" | "products">,
): DecideLeftoverIssue {
  // ファクトリーが閉じてよい Issue か。
  function closable(
    { workItemId, pullRequest }: IssueLeftoverTarget,
    productId: string | null,
  ): boolean {
    const closing = closingTarget(
      deps,
      { workItemId, repository: pullRequest.repository },
      productId,
    );
    if (closing === undefined || !closing.closes) return false;
    // PR を作った実行が持つ ID を先に使う。登録した行は、マージの後に、外されたり、付け替えられたりするため。
    return (
      factoryClosedIssue(closing.issue, {
        ...closing.pullRequest,
        githubId: pullRequest.repositoryId ?? closing.pullRequest.githubId,
      }) !== undefined
    );
  }

  return (id, action) => {
    const item = deps.workItems.findById(id);
    if (item === undefined) return { ok: false, reason: "not_found" };
    const target = deps.leftovers.findTarget(id);
    const state =
      target === undefined
        ? null
        : issueLeftoverStateOf(target.record, target.closure);
    if (target === undefined || state === null || state === "closing") {
      return { ok: false, reason: "issue_not_decidable" };
    }
    if (action === "keep") {
      deps.leftovers.keep(target.issue.id, deps.clock.now());
      return { ok: true };
    }
    if (!closable(target, item.productId)) {
      return { ok: false, reason: "issue_in_other_repository" };
    }
    deps.closures.request(
      target.issue.id,
      "left_open_after_merge",
      deps.clock.now(),
    );
    deps.onMayClose();
    return { ok: true };
  };
}
