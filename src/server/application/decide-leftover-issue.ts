import type { Clock } from "@/server/application/ports/clock";
import type { IssueClosureStore } from "@/server/application/ports/issue-closure-store";
import type { IssueLeftoverStore } from "@/server/application/ports/issue-leftover-store";
import {
  isLeftoverClosable,
  type LeftoverClosableDeps,
} from "@/server/application/read-issue-leftover";
import type { DecisionEntry } from "@/server/domain/decision-entry";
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
  input: {
    readonly action: LeftoverIssueAction;
    /** 選んだ入口。閉じる予定か、残すと決めた記録に残す。 */
    readonly entry: DecisionEntry;
  },
) => DecideLeftoverIssueResult;

/**
 * マージの後に残った元の Issue を、人か、任せたエージェントが、閉じるか残すかを選ぶユースケースを作る。
 *
 * 選べるのは、残っていることの知らせが出ていて、閉じる予定が進んでいないときだけである(`issueLeftoverStateOf`)。
 * - 閉じる(`close`): 閉じる予定を足すか、あきらめた予定を入れ直し、見張りの回をすぐ流すよう頼む(`onMayClose`)。GitHub に書くのは `close-issues.ts` だけなので、ここでは閉じない
 * - 残す(`keep`): 残すと決めたことを記録する。以後は、確かめず、知らせない。PR と違うリポジトリの Issue でも選べる
 * PR と違うリポジトリの Issue は、閉じない。知らせの `closable` と同じ関数で見分ける(`isLeftoverClosable`)。
 * 読むことから書くことまで、await を挟まない。bun:sqlite は同期で、書くのはこのサーバーだけなので、一続きになる。
 *
 * @param deps タスク、知らせ、閉じる予定の保存先、元の Issue とリポジトリを読む保存先、時刻の ports、見張りの回をすぐ流すよう頼む関数。
 * @returns タスクがなければ `not_found` を、選べる知らせがなければ `issue_not_decidable` を、閉じられないリポジトリなら `issue_in_other_repository` を、受けたら成功を返す関数。
 */
export function createDecideLeftoverIssue(
  deps: {
    readonly leftovers: Pick<IssueLeftoverStore, "findTarget" | "keep">;
    readonly closures: Pick<IssueClosureStore, "request">;
    readonly clock: Clock;
    readonly onMayClose: () => void;
  } & LeftoverClosableDeps,
): DecideLeftoverIssue {
  return (id, { action, entry }) => {
    if (deps.workItems.findById(id) === undefined) {
      return { ok: false, reason: "not_found" };
    }
    const target = deps.leftovers.findTarget(id);
    const state =
      target === undefined
        ? null
        : issueLeftoverStateOf(target.record, target.closure);
    if (target === undefined || state === null || state === "closing") {
      return { ok: false, reason: "issue_not_decidable" };
    }
    if (action === "keep") {
      deps.leftovers.keep(target.issue.id, deps.clock.now(), entry);
      return { ok: true };
    }
    if (!isLeftoverClosable(target, deps)) {
      return { ok: false, reason: "issue_in_other_repository" };
    }
    deps.closures.request(
      target.issue.id,
      "left_open_after_merge",
      deps.clock.now(),
      entry,
    );
    deps.onMayClose();
    return { ok: true };
  };
}
