import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import type { RunDesign } from "@/server/domain/design";
import type {
  Requirements,
  RunRequirements,
} from "@/server/domain/requirements";
import { workTreeOwnerId } from "@/server/domain/run";
import type { DesignChild } from "@/server/domain/work-item-split";

/**
 * 分けたサブ項目の、親の記録。
 *
 * - `none`: 分けたサブ項目ではない
 * - `unreadable`: 分けたサブ項目だが、親の記録が消えたか、読み戻せないか、承認した設計と違う
 * - `found`: 親の項目の ID と、人が承認した要件と設計と、その分ける案のサブ項目のすべてと、そのうちの、このサブ項目
 */
type SplitParentRecords =
  | { readonly state: "none" }
  | { readonly state: "unreadable" }
  | {
      readonly state: "found";
      readonly parentId: string;
      readonly requirements: RunRequirements;
      readonly design: RunDesign;
      readonly children: readonly DesignChild[];
      readonly child: DesignChild;
    };

/** 親の記録を読む、分割、実行、要件、設計の保存先。 */
export type SplitParentDeps = {
  readonly splits: Pick<
    WorkItemSplitRepository,
    "findParentOf" | "findByParent" | "listChildren"
  >;
  readonly runs: Pick<RunRepository, "findById">;
  readonly runRequirements: Pick<RunRequirementsRepository, "findLatestOfFlow">;
  readonly runDesigns: Pick<RunDesignRepository, "findByRun">;
};

const UNREADABLE = { state: "unreadable" } as const;

/**
 * 分けたサブ項目の、親の要件と設計を読む。
 *
 * 読むのは、人が承認してサブ項目に分けた設計と、その設計が前提にした要件である。分割の行が、設計の実行と、承認した指紋を持つ。
 * 分けた後の親は、やり直せないので、後から別の版に替わらない。
 *
 * @param deps 分割、実行、要件、設計の保存先。
 * @param childId 作業項目の ID。
 * @returns 親の記録。分けたサブ項目でないときと、読めないときは、そうと分かる状態。
 */
export function findSplitParentRecords(
  deps: SplitParentDeps,
  childId: string,
): SplitParentRecords {
  const parentId = deps.splits.findParentOf(childId);
  if (parentId === undefined) return { state: "none" };
  const split = deps.splits.findByParent(parentId);
  const run = split === undefined ? undefined : deps.runs.findById(split.runId);
  if (split === undefined || run === undefined) return UNREADABLE;
  const requirements = deps.runRequirements.findLatestOfFlow(
    workTreeOwnerId(run),
  );
  const design = deps.runDesigns.findByRun(run.id);
  if (
    requirements === undefined ||
    design === undefined ||
    design.digest !== split.approvedDigest
  ) {
    return UNREADABLE;
  }
  // サブ項目は、分ける案の順番(`order`)で結ぶ。順番は、親の中で重ならない。
  const order = deps.splits
    .listChildren(parentId)
    .find((one) => one.childId === childId)?.order;
  const children = design.split?.children ?? [];
  const child = children.find((one) => one.order === order);
  return child === undefined
    ? UNREADABLE
    : { state: "found", parentId, requirements, design, children, child };
}

/** 変更を照らす物差し。人が承認した要件の、すべての欄。 */
export type ApprovedMeasure = Pick<
  Requirements,
  | "summary"
  | "acceptanceCriteria"
  | "constraints"
  | "outOfScope"
  | "openQuestions"
> & {
  /** 設計で分けた親から引き継いだものがあるか。省くと、ない。 */
  readonly inherited?: boolean;
};

/** 承認した要件がないときの物差し。 */
export const NO_MEASURE: ApprovedMeasure = {
  summary: "",
  acceptanceCriteria: [],
  constraints: [],
  outOfScope: [],
  openQuestions: [],
};

/**
 * 項目が自分の流れで持つ物差しに、分けたサブ項目なら、親の要件の分を足す。
 *
 * 守る条件と対象外と決まっていない点は、親の全体のものを足す。要約は、サブ項目に自分のものがなければ、親のものにする。受け入れ条件は、このサブ項目が受け持つものだけである。
 * 人がサブ項目のパターンを変えて、サブ項目が自分の受け入れ条件を持つときは、サブ項目のものだけを使う。サブ項目の要件は、受け持つ分を書き直したものだからである。
 * 親の記録を読めないときは、足さない。読めなかったことは、実装の頼みを作るときに、ログと頼みの文に残している。
 *
 * @param deps 分割、実行、要件、設計の保存先。
 * @param itemId 作業項目の ID。
 * @param own 項目が自分の流れで持つ物差し。
 * @returns 親の分を足した物差し。分けたサブ項目でなければ、渡した物差しのまま。
 */
export function withParentMeasure(
  deps: SplitParentDeps,
  itemId: string,
  own: ApprovedMeasure,
): ApprovedMeasure {
  const parent = findSplitParentRecords(deps, itemId);
  if (parent.state !== "found") return own;
  const { requirements, child } = parent;
  return {
    summary: own.summary === "" ? requirements.summary : own.summary,
    acceptanceCriteria:
      own.acceptanceCriteria.length > 0
        ? own.acceptanceCriteria
        : requirements.acceptanceCriteria.filter((_text, index) =>
            child.criteria.includes(index + 1),
          ),
    constraints: [...requirements.constraints, ...own.constraints],
    outOfScope: [...requirements.outOfScope, ...own.outOfScope],
    openQuestions: [...requirements.openQuestions, ...own.openQuestions],
    inherited: true,
  };
}
