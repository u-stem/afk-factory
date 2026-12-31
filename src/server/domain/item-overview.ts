import { type Overview, tidyOverview } from "@/server/domain/overview";
import type { WorkItem } from "@/server/domain/work-item";

/**
 * 図解を作る説明の、短いほうの長さ(コードポイントの数)。
 *
 * これより短い説明は、そのまま読むほうが早い。
 */
export const ITEM_OVERVIEW_MIN_LENGTH = 1000;

/** タスクの図解の、部品の数の上限。設計の図解より少なくする。承認の判断ではなく、何の作業かをつかむために読むからである。 */
export const ITEM_OVERVIEW_BLOCKS_MAX = 3;

/**
 * タスクの図解を作る起動の、金額と時間の上限。設定では変えられない。
 *
 * 実際の説明を測った値(0.08〜0.12米ドル、6〜10秒)に、強い effort を選んだときの分を足しても収まるように決めた。
 */
export const ITEM_OVERVIEW_LIMITS = {
  budgetUsd: 0.5,
  timeoutMs: 2 * 60_000,
} as const;

/**
 * 図解を作るタスクか。説明が長く、画面が説明を見せるタスクだけに作る。
 *
 * レビューのタスクは説明が空で、監査のタスクの説明は、ファクトリーが書いた、エージェントへの頼みである。
 * 画面は、どちらの説明も見せない(client の `hasDescription`)。
 *
 * @param item タスク。
 */
export function wantsItemOverview({
  kind,
  source,
  description,
}: Pick<WorkItem, "kind" | "source" | "description">): boolean {
  return (
    kind !== "review" &&
    source !== "audit" &&
    Array.from(description).length >= ITEM_OVERVIEW_MIN_LENGTH
  );
}

/**
 * エージェントの答えを、タスクの図解として読む。
 *
 * @param draft 形と長さを確かめた答え。形が合わなければ undefined。
 * @returns 図解。今と後の動きか、部品が1つも残らなければ undefined。
 */
export function readItemOverview(
  draft: Overview | undefined,
): Overview | undefined {
  return draft === undefined ? undefined : tidyOverview(draft);
}
