import type { DeleteWorkItem } from "@/server/application/delete-work-item";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";

/**
 * MCP の入口が、タスクを消さなかったこと。
 *
 * - `not_deletable`: 確認待ちの調査か、入力待ちのタスクである
 * - `split_not_deletable`: 設計で分けたサブタスクか、サブタスクの完了待ちの親である
 */
type NotDeletable = {
  readonly ok: false;
  readonly reason: "not_deletable" | "split_not_deletable";
};

export type DeleteMcpWorkItem = (
  id: string,
) => ReturnType<DeleteWorkItem> | NotDeletable;

/**
 * MCP の入口からタスクを消すユースケースを作る。
 *
 * 確認待ち(`reported`)の調査と、入力待ち(`awaiting_input`)のタスクは、消さずに `not_deletable` を返す。
 * まだ読まれていない結果や止まりを、呼んだ Claude が消し、人が読まないまま、確認待ちの調査の上限と、
 * 入力待ちを数える PR の確認待ちの上限を空けないため。
 * 設計で分けたサブタスクと、サブタスクの完了待ち(`awaiting_children`)の親は、消さずに `split_not_deletable` を返す。
 * 人が見ていないところで、呼んだ Claude が、分けたつながりを壊さないため。
 * ごみ箱のサブタスクは、自動では親を完了にしないので、人がサブタスクを戻すか親を中止するかを選ぶ場面になる。
 * 画面と CLI の入口は、この断りを受けない。
 * 状態を見てから消すまでの間に await を挟まない。保存先の `bun:sqlite` は同期で、間に状態は変わらない。
 *
 * @param deps 消すユースケースと、タスクと、設計で分けたサブタスクの保存先。
 * @returns 消したら成功を、断ったらその理由を、タスクがないか消してあれば `not_found` を返す関数。
 */
export function createDeleteMcpWorkItem(deps: {
  readonly delete: DeleteWorkItem;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly splits: Pick<WorkItemSplitRepository, "findParentOf">;
}): DeleteMcpWorkItem {
  return (id) => {
    const status = deps.workItems.findById(id)?.status;
    if (status === "reported" || status === "awaiting_input") {
      return { ok: false, reason: "not_deletable" };
    }
    // タスクがなければ、断らずに、消すユースケースに `not_found` を返させる。
    if (
      status !== undefined &&
      (status === "awaiting_children" ||
        deps.splits.findParentOf(id) !== undefined)
    ) {
      return { ok: false, reason: "split_not_deletable" };
    }
    return deps.delete(id, "mcp");
  };
}
