import type { WorkItemSummary } from "@/shared/api-types";

/** 説明を持つかを決める、タスクの種別と追加元。 */
export type DescribedItem = Pick<WorkItemSummary, "kind" | "source">;

/**
 * 人が読む説明を持つタスクか。レビューと監査のほかのすべて。
 *
 * - レビューのタスクは、ファクトリーがいつも空の説明で足し、後からも変えられない(サーバーの `locksQuestion`)
 * - 監査のタスクの説明は、ファクトリーが書いた、エージェントへの長い頼みである(サーバーの `mergedAuditText`)。人が要る PR は、属性の欄に出す
 *
 * @param item タスクの種別と追加元。
 */
export function hasDescription(item: DescribedItem): boolean {
  return item.kind !== "review" && item.source !== "audit";
}
