import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import type { RunDesign } from "@/server/domain/design";
import type { RunRequirements } from "@/server/domain/requirements";
import { workTreeOwnerId } from "@/server/domain/run";
import type { DesignChild } from "@/server/domain/work-item-split";

/**
 * 分けた子の、親の記録。
 *
 * - `none`: 分けた子ではない
 * - `unreadable`: 分けた子だが、親の記録が消えたか、読み戻せないか、承認した設計と違う
 * - `found`: 人が承認した要件と設計と、その分ける案のうちの、この子
 */
type SplitParentRecords =
  | { readonly state: "none" }
  | { readonly state: "unreadable" }
  | {
      readonly state: "found";
      readonly requirements: RunRequirements;
      readonly design: RunDesign;
      readonly child: DesignChild;
    };

const UNREADABLE = { state: "unreadable" } as const;

/**
 * 分けた子の、親の要件と設計を読む。
 *
 * 読むのは、人が承認して子に分けた設計と、その設計が前提にした要件である。分割の行が、設計の実行と、承認した指紋を持つ。
 * 分けた後の親は、やり直せないので、後から別の版に替わらない。
 *
 * @param deps 分割、実行、要件、設計の保存先。
 * @param childId 作業項目の ID。
 * @returns 親の記録。分けた子でないときと、読めないときは、そうと分かる状態。
 */
export function findSplitParentRecords(
  deps: {
    readonly splits: Pick<
      WorkItemSplitRepository,
      "findParentOf" | "findByParent" | "listChildren"
    >;
    readonly runs: Pick<RunRepository, "findById">;
    readonly runRequirements: Pick<
      RunRequirementsRepository,
      "findLatestOfFlow"
    >;
    readonly runDesigns: Pick<RunDesignRepository, "findByRun">;
  },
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
  // 子は、分ける案の順番(`order`)で結ぶ。順番は、親の中で重ならない。
  const order = deps.splits
    .listChildren(parentId)
    .find((one) => one.childId === childId)?.order;
  const child = design.split?.children.find((one) => one.order === order);
  return child === undefined
    ? UNREADABLE
    : { state: "found", requirements, design, child };
}
