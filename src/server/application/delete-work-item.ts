import type { Clock } from "@/server/application/ports/clock";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { RouteWorkItemPatterns } from "@/server/application/route-work-item-patterns";

type DeleteWorkItemResult =
  { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" };

/** 削除を求めた入口。MCP の入口の削除は、新しいパターンの判断を起こさない。 */
type DeleteEntry = "human" | "mcp";

export type DeleteWorkItem = (
  id: string,
  entry?: DeleteEntry,
) => DeleteWorkItemResult;

/**
 * タスクに削除の印を付けるユースケースを作る。
 *
 * 行は消さない。戻せるようにするため。完全に消すのは、掃除のユースケースである。
 *
 * パターンの判断の途中のタスクは、削除の印を付ける前に、判断を試みた印を消す。
 * 削除したタスクには答えを書かないので、印を残すと、戻した後に、選ばれないまま既定のパターンで着手するため。
 * MCP の入口(`entry` が `mcp`)では消さない。削除と復元を繰り返して、判断の金額を何度も使わせないため(docs/development/entries.md)。
 *
 * @param deps 保存先と、パターンの判断の途中かを答える口と、時刻の ports。
 * @returns 印を付けたら成功を、タスクがないか消してあれば `not_found` を返す関数。
 */
export function createDeleteWorkItem(deps: {
  readonly repository: WorkItemRepository;
  readonly patternJudging: Pick<RouteWorkItemPatterns, "isJudging">;
  readonly clock: Clock;
}): DeleteWorkItem {
  return (id, entry = "human") => {
    if (entry === "human" && deps.patternJudging.isJudging(id)) {
      const item = deps.repository.findById(id);
      if (item !== undefined) {
        deps.repository.clearPatternJudged(id, item.updatedAt);
      }
    }
    return deps.repository.markDeleted(id, deps.clock.now())
      ? { ok: true }
      : { ok: false, reason: "not_found" };
  };
}
