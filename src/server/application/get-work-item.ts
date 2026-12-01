import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItem } from "@/server/domain/work-item";

export type GetWorkItem = (id: string) => WorkItem | undefined;

/**
 * 作業項目を1件返すユースケースを作る。
 *
 * @param deps 保存先。
 * @returns ID の作業項目の全体を返し、なければ `undefined` を返す関数。
 */
export function createGetWorkItem(deps: {
  readonly repository: WorkItemRepository;
}): GetWorkItem {
  return (id) => deps.repository.findById(id);
}
