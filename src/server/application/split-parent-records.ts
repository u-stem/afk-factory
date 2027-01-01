import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import type { WorkItemSplitRepository } from "@/server/application/ports/work-item-split-repository";
import type { RunDesign } from "@/server/domain/design";
import { documentApproved } from "@/server/domain/gate-document";
import type {
  Requirements,
  RunRequirements,
} from "@/server/domain/requirements";
import { workTreeOwnerId } from "@/server/domain/run";
import type { DesignChild } from "@/server/domain/work-item-split";

/**
 * 分けたサブタスクの、親の記録。
 *
 * - `none`: 分けたサブタスクではない
 * - `unreadable`: 分けたサブタスクだが、親の記録が消えたか、読み戻せないか、承認した設計と違う
 * - `found`: 親のタスクの ID と、人が承認した要件と設計と、その分ける案のサブタスクのすべてと、そのうちの、このサブタスク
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
 * 分けたサブタスクの、親の要件と設計を読む。
 *
 * 読むのは、人が承認してサブタスクに分けた設計と、その設計が前提にした要件である。分割の行が、設計の実行と、承認した指紋を持つ。
 * 分けた後の親は、やり直せないので、後から別の版に替わらない。
 *
 * @param deps 分割、実行、要件、設計の保存先。
 * @param childId タスクの ID。
 * @returns 親の記録。分けたサブタスクでないときと、読めないときは、そうと分かる状態。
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
  // サブタスクは、分ける案の順番(`order`)で結ぶ。順番は、親の中で重ならない。
  const order = deps.splits
    .listChildren(parentId)
    .find((one) => one.childId === childId)?.order;
  const children = design.split?.children ?? [];
  const child = children.find((one) => one.order === order);
  return child === undefined
    ? UNREADABLE
    : { state: "found", parentId, requirements, design, children, child };
}

/**
 * 分けたサブタスクの PR の記録に足す、親の承認の行。
 *
 * 親の要件か設計を MCP の入口で承認したサブタスクは、自分の流れに承認がないので、マージする人が、代わりのエージェントの承認だと読めるようにする。
 * 画面で承認した文書は、行に書かない。
 *
 * @param deps 分割、実行、要件、設計の保存先。
 * @param childId タスクの ID。
 * @returns 親の要件か設計が MCP から承認されていれば、その文書の名前を書いた1行。そうでないか、親の記録を読めなければ空。
 */
export function parentApprovalLines(
  deps: SplitParentDeps,
  childId: string,
): string[] {
  const parent = findSplitParentRecords(deps, childId);
  if (parent.state !== "found") return [];
  const delegated = [
    { name: "要件", document: parent.requirements },
    { name: "設計", document: parent.design },
  ]
    .filter(({ document }) => document.approvedEntry === "mcp")
    .map(({ name }) => name);
  return delegated.length === 0
    ? []
    : [`${delegated.join("と")}: 親のタスクで MCP から承認`];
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
 * タスクが自分の流れで持つ物差しに、分けたサブタスクなら、親の要件の分を足す。
 *
 * 守る条件とやらないことと決まっていない点は、親の全体のものを足す。要約は、サブタスクに自分のものがなければ、親のものにする。受け入れ条件は、このサブタスクが受け持つものだけである。
 * 人がサブタスクのパターンを変えて、サブタスクが自分の受け入れ条件を持つときは、サブタスクのものだけを使う。サブタスクの要件は、受け持つ分を書き直したものだからである。
 * 親の記録を読めないときは、足さない。読めなかったことは、実装の頼みを作るときに、ログと頼みの文に残している。
 *
 * @param deps 分割、実行、要件、設計の保存先。
 * @param itemId タスクの ID。
 * @param own タスクが自分の流れで持つ物差し。
 * @returns 親の分を足した物差し。分けたサブタスクでなければ、渡した物差しのまま。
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

/**
 * タスクの変更を照らす物差しを、保存した記録から読む。
 *
 * 実行の流れのいちばん新しい要件のうち、人が承認したものに、分けたサブタスクなら、親の要件の分を足す(`withParentMeasure`)。
 * 承認していない要件は、物差しにしない。
 *
 * @param deps 分割、実行、要件、設計の保存先。
 * @param run タスクを進めた実行。消えていれば undefined で、親の分だけを読む。
 * @param itemId タスクの ID。
 * @returns 物差し。承認した要件も、親もなければ、どの欄も空。
 */
export function findApprovedMeasure(
  deps: SplitParentDeps,
  run: Parameters<typeof workTreeOwnerId>[0] | undefined,
  itemId: string,
): ApprovedMeasure {
  const requirements =
    run === undefined
      ? undefined
      : deps.runRequirements.findLatestOfFlow(workTreeOwnerId(run));
  return withParentMeasure(
    deps,
    itemId,
    requirements !== undefined && documentApproved(requirements)
      ? requirements
      : NO_MEASURE,
  );
}
