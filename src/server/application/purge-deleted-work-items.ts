import type { Clock } from "@/server/application/ports/clock";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { purgeThreshold } from "@/server/domain/retention";

export type PurgeDeletedWorkItems = () => number;

/**
 * 削除から 30 日を過ぎた作業項目を、完全に消すユースケースを作る。
 *
 * 消した作業項目の実行は、今の時刻に片付ける予定にする。片付けるのは `createCleanUpRuns` である。
 *
 * @param deps 保存先と、時刻の ports。
 * @returns 消した数を返す関数。
 */
export function createPurgeDeletedWorkItems(deps: {
  readonly repository: WorkItemRepository;
  readonly clock: Clock;
}): PurgeDeletedWorkItems {
  return () => {
    const now = deps.clock.now();
    return deps.repository.purgeDeletedBefore(
      purgeThreshold(now),
      now.getTime(),
    );
  };
}
