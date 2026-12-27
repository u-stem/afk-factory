import type { MergedAuditStore } from "@/server/application/ports/merged-audit-store";
import type { PullRequestIntakeStore } from "@/server/application/ports/pull-request-intake-store";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import type { ReviewOriginResolver } from "@/server/application/resolve-review-origin";
import type {
  WorkItem,
  WorkItemLink,
  WorkItemSummary,
} from "@/server/domain/work-item";

/** レビューか監査が見る PR を作った、元の項目。一覧が、元の項目の行を描けるだけの値を持つ。 */
export type OriginLink = WorkItemLink & {
  /** 効いているプロダクトの ID。未定なら null。 */
  readonly productId: string | null;
  /** 元の項目がサブ項目なら、その親。 */
  readonly parent: WorkItemLink | null;
};

/** 一覧の項目が属する仕事。どちらもない項目は、それだけで1つの仕事である。 */
type WorkItemPlace = {
  /** サブ項目の親。サブ項目でないか、親を削除していれば null。中止した親も入る。 */
  readonly parent: WorkItemLink | null;
  /** レビューと監査の、元の項目。ほかの項目と、結べないものは null。 */
  readonly origin: OriginLink | null;
};

/** 項目が属する仕事を引く関数。 */
export type WorkItemLineage = (
  item: Pick<WorkItemSummary, "id" | "kind" | "source" | "effectiveProductId">,
) => WorkItemPlace;

function toLink({ id, number, title, status }: WorkItem): WorkItemLink {
  return { id, number, title, status };
}

/** サブ項目の親を引く関数。サブ項目でないか、親を削除しているか、読めなければ null を返す。中止した親も返す。 */
export type ParentOf = (id: string) => WorkItemLink | null;

/**
 * サブ項目の親を引く関数を作る。
 *
 * @param deps 作業項目と分割の保存先と、読めなかったときに呼ぶ関数。1件の記録で、一覧の全体を落とさないために、例外は投げない。
 */
export function createParentOf(deps: {
  readonly repository: Pick<WorkItemRepository, "findById">;
  readonly splits: Pick<WorkItemSplitRepository, "findParentOf">;
  readonly onError: (error: unknown) => void;
}): ParentOf {
  return (id) => {
    try {
      const parentId = deps.splits.findParentOf(id);
      // `findById` は、削除した項目を返さない。
      const parent =
        parentId === undefined ? undefined : deps.repository.findById(parentId);
      return parent === undefined ? null : toLink(parent);
    } catch (error) {
      deps.onError(error);
      return null;
    }
  };
}

/**
 * 一覧の項目が属する仕事(サブ項目の親と、レビューと監査の元の項目)を引く関数を作る。
 *
 * 一覧が、レビューと監査を元の項目の行にまとめ、サブ項目を親の下に並べるのに使う。
 * 次のレビューと監査は、元の項目に結ばない。一覧で、自分の行を持たせるためである。
 * - 元の項目を削除したもの
 * - 今の PR の、いちばん新しいレビューでないもの。元の項目の行に出すと、今の PR の話に読めるため
 * - 元の項目とプロダクトが違うもの。まとめると、プロダクトのページから消えるため
 *
 * @param deps 作業項目、PR の扱い、監査の保存先と、サブ項目の親と、レビューの元の項目を引く関数。
 * @returns 項目の、親と元の項目を返す関数。
 */
export function createWorkItemLineage(deps: {
  readonly repository: Pick<WorkItemRepository, "findById">;
  readonly parentOf: ParentOf;
  readonly pullRequests: Pick<PullRequestIntakeStore, "findByWorkItem">;
  readonly reviewLinks: Pick<ReviewOriginResolver, "originForHandoff">;
  readonly audits: Pick<MergedAuditStore, "findAudited">;
  /** 記録を読めなかったときに呼ぶ。その項目は、どの仕事にも属さないとする。1件の記録で、一覧の全体を落とさないためである。 */
  readonly onError: (error: unknown) => void;
}): WorkItemLineage {
  const originOf = (
    item: Parameters<WorkItemLineage>[0],
  ): WorkItem | undefined => {
    if (item.kind === "review") {
      const found = deps.reviewLinks.originForHandoff(
        deps.pullRequests.findByWorkItem(item.id),
        item.id,
      );
      return found?.current === true ? found.item : undefined;
    }
    if (item.source !== "audit") return undefined;
    const audited = deps.audits.findAudited(item.id);
    return audited === undefined
      ? undefined
      : deps.repository.findById(audited.workItemId);
  };

  const placeOf: WorkItemLineage = (item) => {
    const origin = originOf(item);
    const elsewhere =
      item.effectiveProductId !== null &&
      origin?.effectiveProductId !== item.effectiveProductId;
    return {
      parent: deps.parentOf(item.id),
      origin:
        origin === undefined || elsewhere
          ? null
          : {
              ...toLink(origin),
              productId: origin.effectiveProductId,
              parent: deps.parentOf(origin.id),
            },
    };
  };

  return (item) => {
    try {
      return placeOf(item);
    } catch (error) {
      deps.onError(error);
      return { parent: null, origin: null };
    }
  };
}
