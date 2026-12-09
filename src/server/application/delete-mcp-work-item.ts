import type { DeleteWorkItem } from "@/server/application/delete-work-item";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

/** 結果確認待ちの調査を消そうとして、消さなかったこと。 */
type NotDeletable = { readonly ok: false; readonly reason: "not_deletable" };

export type DeleteMcpWorkItem = (
  id: string,
) => ReturnType<DeleteWorkItem> | NotDeletable;

/**
 * MCP の入口から作業項目を消すユースケースを作る。
 *
 * 結果確認待ち(`reported`)の調査は、消さずに `not_deletable` を返す。
 * まだ読まれていない結果を、呼んだ Claude が消し、人が読まないまま、結果確認待ちの上限(5件)を空けないため。
 * 画面と CLI の入口は、この断りを受けない。
 * 状態を見てから消すまでの間に await を挟まない。保存先の `bun:sqlite` は同期で、間に状態は変わらない。
 *
 * @param deps 消すユースケースと、項目の保存先。
 * @returns 消したら成功を、結果確認待ちなら `not_deletable` を、項目がないか消してあれば `not_found` を返す関数。
 */
export function createDeleteMcpWorkItem(deps: {
  readonly delete: DeleteWorkItem;
  readonly workItems: Pick<WorkItemRepository, "findById">;
}): DeleteMcpWorkItem {
  return (id) => {
    if (deps.workItems.findById(id)?.status === "reported") {
      return { ok: false, reason: "not_deletable" };
    }
    return deps.delete(id);
  };
}
