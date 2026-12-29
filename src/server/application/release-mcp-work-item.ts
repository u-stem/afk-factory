import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { ReleaseWorkItem } from "@/server/application/release-work-item";

/**
 * MCP の入口から、保留のタスクを着手待ちに戻すユースケースを作る。
 *
 * 再発防止(追加元が `improvement`)は、解かずに `not_releasable` を返す。
 * 保留を解くことが、再発防止のタスクの承認である。ファクトリー自身の再発防止のタスクを、呼んだ Claude が承認しないため。
 * 新しいモデルに足す、指示の見直しのタスクも、追加元が同じなので、同じに断る。
 * 再発防止のタスクは、人が読んで決める。画面と CLI の入口は、この断りを受けず、解ける。
 * 追加元を見てから解くまでの間に await を挟まない。保存先の `bun:sqlite` は同期で、間に追加元は変わらない。
 *
 * @param deps 保留を解くユースケースと、タスクの保存先。
 * @returns 解いたら成功を、再発防止のタスクか、保留でないなら `not_releasable` を、タスクがないか消してあれば `not_found` を返す関数。
 */
export function createReleaseMcpWorkItem(deps: {
  readonly release: ReleaseWorkItem;
  readonly workItems: Pick<WorkItemRepository, "findById">;
}): ReleaseWorkItem {
  return (id) =>
    deps.workItems.findById(id)?.source === "improvement"
      ? { ok: false, reason: "not_releasable" }
      : deps.release(id);
}
