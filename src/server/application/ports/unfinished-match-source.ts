import type { WorkFilter } from "@/server/domain/work-filter";

/** 終わっていないタスクのうち、条件に当たるものを読む口。 */
export interface UnfinishedMatchSource {
  /**
   * 終わっていない(完了でも中止でもない)タスクのうち、すべての条件に当たるものの ID を返す。順は決めない。
   *
   * @param query.filter 絞る条件。
   * @param query.now 今の時刻。条件の「N日以内」を決めるのに使う。
   */
  listUnfinishedMatchIds(query: {
    readonly filter: WorkFilter;
    readonly now: Date;
  }): readonly string[];
}
