import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItemSummary } from "@/server/domain/work-item";

export type ListWorkItems = () => WorkItemSummary[];

/**
 * 作業項目の一覧を返すユースケースを作る。
 *
 * @param deps 保存先。
 * @returns 並び順の順に、一覧用の作業項目を返す関数。
 */
export function createListWorkItems(deps: {
  readonly repository: WorkItemRepository;
}): ListWorkItems {
  return () => deps.repository.list();
}
