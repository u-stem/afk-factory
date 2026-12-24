import type { DesignMockupRepository } from "@/server/application/ports/design-mockup-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

/** 実行の設計に添えた、画面の見本の HTML を返す。見本がなければ undefined。 */
export type ReadDesignMockup = (
  workItemId: string,
  runId: string,
) => { readonly html: string } | undefined;

/**
 * 画面の見本の HTML を返すユースケースを作る。
 *
 * 作業項目がないか削除してある、実行がないかほかの作業項目のものである、作った見本がない、のどれかなら、ないものとして扱う。
 *
 * @param deps 作業項目、実行、見本の保存先。
 * @returns 作業項目と実行の ID を受け取り、HTML を返す関数。
 */
export function createReadDesignMockup(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly designMockups: Pick<DesignMockupRepository, "findByRun">;
}): ReadDesignMockup {
  return (workItemId, runId) => {
    if (deps.workItems.findById(workItemId) === undefined) return undefined;
    if (deps.runs.findById(runId)?.workItemId !== workItemId) return undefined;
    const mockup = deps.designMockups.findByRun(runId);
    return mockup?.outcome === "drawn" ? { html: mockup.html } : undefined;
  };
}
