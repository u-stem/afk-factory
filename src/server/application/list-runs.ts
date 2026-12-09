import type { ChangeRequestRepository } from "@/server/application/ports/change-request-repository";
import type { ReplyPostStore } from "@/server/application/ports/reply-post-store";
import type {
  Run,
  RunRepository,
} from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type {
  ChangeRequestEntry,
  NoCommitEnding,
} from "@/server/domain/change-request";
import type { ReplyPost } from "@/server/domain/github-reply";

/**
 * 実行のタブに並べる実行。
 *
 * `prClosed` は、PR がマージされずに閉じられた実行か。
 * `noCommitEnding` は、コミットを足さずに成功で終えた実行の、終わり方。答えだけで終えたもの(`request_answered`)と、直さないと決めたもの(`request_declined`)がある。それ以外は null。
 * `changeRequest` は、修正の実行を始めた依頼。PR を作る実行と、依頼を結ばずに足された実行は null。
 * 依頼の `posts` は、中身の ID ごとの、GitHub への返信の投稿の記録。`notice` は、失敗か中止の知らせの記録。記録のないものは持たない。
 */
export type ListedRun = Run & {
  readonly prClosed: boolean;
  readonly noCommitEnding: NoCommitEnding | null;
  readonly changeRequest: {
    readonly entries: readonly ChangeRequestEntry[];
    readonly requestedAt: Date;
    readonly posts: ReadonlyMap<string, ReplyPost>;
    readonly notice: ReplyPost | null;
  } | null;
};

export type ListRuns = (workItemId: string) => readonly ListedRun[] | undefined;

/**
 * 作業項目の実行を返すユースケースを作る。
 *
 * PR がマージされずに閉じられた実行には `prClosed` を立てる。画面が、閉じた理由を選ぶ並びを置くため。
 * コミットを足さずに成功で終えた修正の実行には、終わり方(`noCommitEnding`)を添える。画面が、回の印を終わり方で決めるため。
 * 修正の実行には、始めた依頼の中身と依頼した時刻(`changeRequest`)を添える。画面が、実行ごとに何を頼んだかを出すため。
 *
 * 修正の実行の依頼には、GitHub への返信の投稿の記録(`posts`、`notice`)を添える。画面と `afkctl` が、返信の下に、1行の状態を出すため。
 *
 * @param deps 実行の保存先と、修正依頼の保存先と、返信の投稿の記録と、作業項目の保存先。作業項目の保存先は、項目があるかを確かめるのに使う。
 * @returns 作業項目の実行を、新しい順に返す関数。作業項目がないか、削除してあれば `undefined` を返す。
 */
export function createListRuns(deps: {
  readonly runs: Pick<
    RunRepository,
    "listByWorkItem" | "closedPullRequestRunIds" | "noCommitEndings"
  >;
  readonly changeRequests: Pick<
    ChangeRequestRepository,
    "listStartedByWorkItem"
  >;
  readonly posts: Pick<ReplyPostStore, "listByWorkItem">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
}): ListRuns {
  return (workItemId) => {
    if (deps.workItems.findById(workItemId) === undefined) return undefined;
    const closed = deps.runs.closedPullRequestRunIds(workItemId);
    const endings = deps.runs.noCommitEndings(workItemId);
    const requests = new Map(
      deps.changeRequests
        .listStartedByWorkItem(workItemId)
        .flatMap((request) =>
          request.runId === null ? [] : [[request.runId, request] as const],
        ),
    );
    const recorded = deps.posts.listByWorkItem(workItemId);
    return deps.runs.listByWorkItem(workItemId).map((run) => {
      const request = requests.get(run.id);
      return {
        ...run,
        prClosed: closed.has(run.id),
        noCommitEnding: endings.get(run.id) ?? null,
        changeRequest:
          request === undefined
            ? null
            : {
                entries: request.entries,
                requestedAt: request.requestedAt,
                posts: new Map(
                  recorded.flatMap((row) =>
                    row.requestId === request.id && row.entryId !== null
                      ? [[row.entryId, row.post] as const]
                      : [],
                  ),
                ),
                notice:
                  recorded.find(
                    (row) =>
                      row.requestId === request.id && row.entryId === null,
                  )?.post ?? null,
              },
      };
    });
  };
}
