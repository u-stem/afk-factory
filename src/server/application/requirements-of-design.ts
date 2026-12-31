import type { Run } from "@/server/application/ports/run-repository";
import type { RunRequirementsRepository } from "@/server/application/ports/run-requirements-repository";
import { patternHasStage, patternOfRun } from "@/server/domain/flow-pattern";
import type { RunRequirements } from "@/server/domain/requirements";
import { workTreeOwnerId } from "@/server/domain/run";
import type { WorkItem } from "@/server/domain/work-item";

/**
 * 実行の設計が前提にした要件を返す。流れのいちばん新しい要件である。
 *
 * @param runRequirements 要件の保存先。
 * @param run 設計を書いた実行。
 * @param item 実行のタスク。
 * @returns 要件。要件を書かないパターンでは undefined。
 */
export function requirementsOfDesign(
  runRequirements: Pick<RunRequirementsRepository, "findLatestOfFlow">,
  run: Run,
  item: Pick<WorkItem, "kind">,
): RunRequirements | undefined {
  return patternHasStage(patternOfRun(run, item.kind), "requirements")
    ? runRequirements.findLatestOfFlow(workTreeOwnerId(run))
    : undefined;
}
