import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { RunDesignRepository } from "@/server/application/ports/run-design-repository";
import type { Run } from "@/server/application/ports/run-repository";
import {
  documentApproved,
  GATE_DOCUMENTS,
} from "@/server/domain/gate-document";
import {
  mayReviseMockup,
  type MockupRevision,
} from "@/server/domain/mockup-revision";

/**
 * 止めた実行の、画面のモックアップの直しを頼めるかを決める。
 *
 * 頼みを受ける側(`createRedoMockup`)と、画面に操作を出す側(`createListRuns`)が、同じ関数で決める。
 * 頼めるのは、設計の門で止まり、「再開」を求めておらず、設計を承認しておらず、今の見本が描けていて、終えていない直しがなく、回数の上限に達していないときである。
 * 実行の残りの金額と時間は、ここでは見ない。足りないことを、頼んだ人に理由として伝えるため、頼みを受ける側だけが確かめる。
 * タスクが止まっているかと、作業のフォルダがあるかも、頼みを受ける側が確かめる。
 *
 * @param deps 設計の保存先と、上限(`mockupRedoLimit`)を読む設定の保存先。
 * @param run 止めた実行。
 * @param revisions その実行の、これまでの直し。
 * @returns 人に見せた設計の指紋。頼めなければ undefined。
 */
export function redoableMockupOf(
  deps: {
    readonly runDesigns: Pick<RunDesignRepository, "findByRun">;
    readonly settings: Pick<FactorySettingsRepository, "get">;
  },
  run: Pick<Run, "id" | "result" | "pauseReason" | "resumeRequestedAt">,
  revisions: readonly MockupRevision[],
): { readonly digest: string } | undefined {
  if (
    run.result !== "paused" ||
    run.pauseReason !== GATE_DOCUMENTS.design.reviewReason ||
    run.resumeRequestedAt !== null
  ) {
    return undefined;
  }
  const design = deps.runDesigns.findByRun(run.id);
  return design === undefined ||
    documentApproved(design) ||
    design.mockup?.outcome !== "drawn" ||
    !mayReviseMockup(revisions, deps.settings.get().mockupRedoLimit)
    ? undefined
    : { digest: design.digest };
}
