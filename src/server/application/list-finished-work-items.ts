import type { ListedWorkItem } from "@/server/application/list-work-items";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type {
  FinishedPosition,
  WorkItemRepository,
} from "@/server/application/ports/work-item-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import type { ParentOf } from "@/server/application/work-item-lineage";
import type { FinishedGroup } from "@/server/domain/finished-group";

/** 終わった項目の一覧の1回分。 */
type FinishedWorkItemPage = {
  /** 終わった新しい順の項目。 */
  readonly items: ListedWorkItem[];
  /** 続きの項目があるか。 */
  readonly hasMore: boolean;
};

export type ListFinishedWorkItems = (query: {
  /** 返す項目の上限。1 以上の整数。 */
  readonly limit: number;
  /** 絞るプロダクトの ID(効いているプロダクトで比べる)。undefined なら絞らない。 */
  readonly productId: string | undefined;
  /** 並べる組。省くと、すべての組を返す。 */
  readonly group?: FinishedGroup;
  /** 題と番号で探す文。省くか、空か空白だけなら絞らない。 */
  readonly search?: string;
  /** この位置より後ろの項目だけを返す。省くと、いちばん新しい項目から返す。`search` とは一緒に使わない。 */
  readonly after?: FinishedPosition;
}) => FinishedWorkItemPage;

/**
 * 終わった(完了か中止の)作業項目を、終わった新しい順に、上限の件数まで返すユースケースを作る。
 *
 * 続きがあるかは、上限より1件多く読んで決める。数え直すための問い合わせを足さないため。
 * 着手できない理由と、並んでいる修正依頼と、PR の衝突と、元の Issue の変化と、マージの後の問題は、終わっていない項目にしか使わないので、いつも null と false にする。
 * 実際に使うリポジトリは、決めるのにプロダクトのリポジトリを読むので、持たせない。null は「決まらない」と読めるため。
 *
 * サブ項目に分けた親かは、中止にした親をやり直しの候補から外すのに使うので、終わった項目にも持たせる。
 * サブ項目の親も持たせる。一覧の行が、どの仕事の一部かを出すのに使う。
 *
 * @param deps 作業項目と実行と分割の保存先と、サブ項目の親を引く関数。
 * @returns 最後の実行を足した項目と、続きがあるかを返す関数。
 */
export function createListFinishedWorkItems(deps: {
  readonly repository: Pick<WorkItemRepository, "listFinished">;
  readonly runs: Pick<RunRepository, "listLatest">;
  readonly splits: Pick<WorkItemSplitRepository, "listParentsAmong">;
  readonly parentOf: ParentOf;
}): ListFinishedWorkItems {
  return (query) => {
    const { limit } = query;
    const rows = deps.repository.listFinished({ ...query, limit: limit + 1 });
    const page = rows.slice(0, limit);
    const ids = page.map((item) => item.id);
    const latestRuns = deps.runs.listLatest(ids);
    const splitParents = deps.splits.listParentsAmong(ids);
    return {
      items: page.map((item) => ({
        ...item,
        run: latestRuns.get(item.id) ?? null,
        startBlocker: null,
        changeRequestQueued: false,
        pullRequestConflicting: false,
        pullRequestCiFailed: false,
        issueChanged: false,
        postMergeProblem: null,
        childrenProgress: null,
        splitParent: splitParents.has(item.id),
        parent: deps.parentOf(item.id),
        inputState: null,
        continuationWait: null,
        findingFixWait: null,
        findingFixOrigin: null,
        blockedBy: [],
        factoryWait: null,
        riskTier: null,
        stopResume: "none",
      })),
      hasMore: rows.length > limit,
    };
  };
}
