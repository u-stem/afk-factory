import type { DesignMockupRepository } from "@/server/application/ports/design-mockup-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { RunScreenshotsRepository } from "@/server/application/ports/run-screenshots-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";

/** 実装した画面の画像と並べる、画面のモックアップの HTML を返す。見本がなければ undefined。 */
export type ReadScreenshotMockup = (
  workItemId: string,
  runId: string,
) => { readonly html: string } | undefined;

/**
 * 撮影の記録が指す、画面のモックアップの HTML を返すユースケースを作る。
 *
 * 設計から分けたサブタスクでは、見本は親のタスクの実行が持つ。`createReadDesignMockup` は、ほかのタスクの実行を断る。
 * ここでは、そのタスクの実行の、終えた記録が指す見本だけを返す。見本を持つ実行の ID は、受け取らない。
 * タスクがないか削除してある、実行がないかほかのタスクのものである、終えた記録がない、見本がもう残っていない、のどれかなら、ないものとして扱う。
 *
 * @param deps タスク、実行、撮影の記録、見本の保存先。
 * @returns タスクと、撮った実行の ID を受け取り、HTML を返す関数。
 */
export function createReadScreenshotMockup(deps: {
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly runs: Pick<RunRepository, "findById">;
  readonly runScreenshots: Pick<RunScreenshotsRepository, "findByRun">;
  readonly designMockups: Pick<DesignMockupRepository, "findByRun">;
}): ReadScreenshotMockup {
  return (workItemId, runId) => {
    if (deps.workItems.findById(workItemId) === undefined) return undefined;
    if (deps.runs.findById(runId)?.workItemId !== workItemId) return undefined;
    const record = deps.runScreenshots.findByRun(runId);
    if (record?.state !== "finished") return undefined;
    const mockup = deps.designMockups.findByRun(record.mockupRunId);
    return mockup?.outcome === "drawn" ? { html: mockup.html } : undefined;
  };
}
