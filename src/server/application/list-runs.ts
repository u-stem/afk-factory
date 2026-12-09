import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { ChangeRequestSource } from "@/server/domain/change-request";

/**
 * 実行のタブに並べる実行。
 *
 * `prClosed` は、PR がマージされずに閉じられた実行か。
 * `changeRequest` は、修正の実行を始めた依頼。PR を作る実行と、依頼を結ばずに足された実行は null。
 */
export type ListedRun = Run & {
  readonly prClosed: boolean;
  readonly changeRequest: {
    readonly content: string;
    readonly source: ChangeRequestSource;
    readonly requestedAt: Date;
  } | null;
};

export type ListRuns = (workItemId: string) => readonly ListedRun[] | undefined;

/**
 * 作業項目の実行を返すユースケースを作る。
 *
 * PR がマージされずに閉じられた実行には `prClosed` を立てる。画面が、閉じた理由を選ぶ並びを置くため。
 * 修正の実行には、始めた依頼の内容と出どころと依頼した時刻(`changeRequest`)を添える。画面が、実行ごとに何を頼んだかを出すため。
 *
 * @param deps 実行の保存先と、修正依頼の保存先と、作業項目の保存先。作業項目の保存先は、項目があるかを確かめるのに使う。
 * @returns 作業項目の実行を、新しい順に返す関数。作業項目がないか、削除してあれば `undefined` を返す。
 */
export function createListRuns(deps: {
  readonly runs: Pick<
    RunRepository,
    "listByWorkItem" | "closedPullRequestRunIds"
  >;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    "listStartedByWorkItem"
  >;
  readonly workItems: Pick<WorkItemRepository, "findById">;
}): ListRuns {
  return (workItemId) => {
    if (deps.workItems.findById(workItemId) === undefined) return undefined;
    const closed = deps.runs.closedPullRequestRunIds(workItemId);
    const requests = new Map(
      deps.changeRequests
        .listStartedByWorkItem(workItemId)
        .flatMap((request) =>
          request.runId === null ? [] : [[request.runId, request] as const],
        ),
    );
    return deps.runs.listByWorkItem(workItemId).map((run) => {
      const request = requests.get(run.id);
      return {
        ...run,
        prClosed: closed.has(run.id),
        changeRequest:
          request === undefined
            ? null
            : {
                content: request.content,
                source: request.source,
                requestedAt: request.requestedAt,
              },
      };
    });
  };
}
