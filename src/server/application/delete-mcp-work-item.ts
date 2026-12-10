import type { DeleteWorkItem } from "@/server/application/delete-work-item";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

/** 確認待ちの調査か入力待ちの項目を消そうとして、消さなかったこと。 */
type NotDeletable = { readonly ok: false; readonly reason: "not_deletable" };

export type DeleteMcpWorkItem = (
  id: string,
) => ReturnType<DeleteWorkItem> | NotDeletable;

/**
 * MCP の入口から作業項目を消すユースケースを作る。
 *
 * 確認待ち(`reported`)の調査と、入力待ち(`awaiting_input`)の項目は、消さずに `not_deletable` を返す。
 * まだ読まれていない結果や止まりを、呼んだ Claude が消し、人が読まないまま、確認待ちの調査の上限(5件)と、
 * 入力待ちを数える PR の確認待ちの上限を空けないため。
 * 画面と CLI の入口は、この断りを受けない。
 * 状態を見てから消すまでの間に await を挟まない。保存先の `bun:sqlite` は同期で、間に状態は変わらない。
 *
 * @param deps 消すユースケースと、項目の保存先。
 * @returns 消したら成功を、確認待ちの調査か入力待ちなら `not_deletable` を、項目がないか消してあれば `not_found` を返す関数。
 */
export function createDeleteMcpWorkItem(deps: {
  readonly delete: DeleteWorkItem;
  readonly workItems: Pick<WorkItemRepository, "findById">;
}): DeleteMcpWorkItem {
  return (id) => {
    const status = deps.workItems.findById(id)?.status;
    if (status === "reported" || status === "awaiting_input") {
      return { ok: false, reason: "not_deletable" };
    }
    return deps.delete(id);
  };
}
