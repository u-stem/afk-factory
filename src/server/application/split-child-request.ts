import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import {
  findSplitParentRecords,
  type SplitParentDeps,
} from "@/server/application/split-parent-records";
import type { WorkItem } from "@/server/domain/work-item";
import { childBackground } from "@/server/domain/work-item-split";

/**
 * 実行がエージェントに渡すタスクを作る。設計で分けたサブタスクなら、説明の後ろに、親の設計と順番と親の題を足す(`childBackground`)。
 *
 * 説明に保存しないのは、どのサブタスクにも同じ文が入り、人が、このサブタスクの仕事を読み分けられないためである。
 * 実行の入口で1回だけ足す。頼みごとに足すと、足し忘れた頼み(修正、入力待ちの続きなど)が、親の設計を知らずに進むため。
 * 親の記録を読めないときは、足さない。読めなかったことは、実装の頼みを作るときに、ログと頼みの文に残す。
 *
 * @param deps 分割、実行、要件、設計、タスクの保存先。
 * @param item 実行のタスク。
 * @returns 説明に親の設計を足したタスク。分けたサブタスクでなければ、渡したタスクのまま。
 */
export function withParentBackground(
  deps: SplitParentDeps & {
    readonly workItems: Pick<WorkItemRepository, "findById">;
  },
  item: WorkItem,
): WorkItem {
  const parent = findSplitParentRecords(deps, item.id);
  if (parent.state !== "found") return item;
  const { child, children, design, parentId } = parent;
  const parentTitle = deps.workItems.findById(parentId)?.title;
  const background = childBackground({ child, children, design, parentTitle });
  return {
    ...item,
    description: `${item.description.trimEnd()}\n\n${background}`,
  };
}
