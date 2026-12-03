import type { Clock } from "@/server/application/ports/clock";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { purgeThreshold } from "@/server/domain/retention";

export type PurgeDeletedWorkItems = () => number;

/**
 * 削除から 30 日を過ぎた作業項目を、完全に消すユースケースを作る。
 *
 * @param deps 保存先と、時刻の ports。
 * @returns 消した数を返す関数。
 */
export function createPurgeDeletedWorkItems(deps: {
  readonly repository: WorkItemRepository;
  readonly clock: Clock;
}): PurgeDeletedWorkItems {
  return () =>
    deps.repository.purgeDeletedBefore(purgeThreshold(deps.clock.now()));
}
