import type { Clock } from "@/server/application/ports/clock";
import type { OpenMatchSource } from "@/server/application/ports/open-match-source";
import type { WorkFilter } from "@/server/domain/work-filter";

export type ListOpenMatches = (filter: WorkFilter) => readonly string[];

/**
 * タスクの一覧に並びうるタスクのうち、条件に当たるものの ID を返すユースケースを作る。
 *
 * 画面は、行の中身をすべて持っているので、ID だけを返す。
 * 当てはめは、履歴(`createListFinishedWorks`)と同じ条件で行う。画面に別の決め方を持たせないためである。
 *
 * @param deps 条件に当たるタスクの読み口と、時計。
 */
export function createListOpenMatches(deps: {
  readonly matches: OpenMatchSource;
  readonly clock: Clock;
}): ListOpenMatches {
  return (filter) =>
    deps.matches.listOpenMatchIds({ filter, now: deps.clock.now() });
}
