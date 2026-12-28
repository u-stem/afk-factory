import type { Clock } from "@/server/application/ports/clock";
import type { UnfinishedMatchSource } from "@/server/application/ports/unfinished-match-source";
import type { WorkFilter } from "@/server/domain/work-filter";

export type ListUnfinishedMatches = (filter: WorkFilter) => readonly string[];

/**
 * 終わっていないタスクのうち、条件に当たるものの ID を返すユースケースを作る。
 *
 * 画面は、終わっていないタスクをすべて持っているので、行の中身は返さない。
 * 当てはめは、履歴(`createListFinishedWorks`)と同じ条件で行う。画面に別の決め方を持たせないためである。
 *
 * @param deps 条件に当たるタスクの読み口と、時計。
 */
export function createListUnfinishedMatches(deps: {
  readonly matches: UnfinishedMatchSource;
  readonly clock: Clock;
}): ListUnfinishedMatches {
  return (filter) =>
    deps.matches.listUnfinishedMatchIds({ filter, now: deps.clock.now() });
}
