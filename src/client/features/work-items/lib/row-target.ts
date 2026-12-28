import { linkOptions } from "@tanstack/react-router";

import type { WorkItemSummary } from "@/client/features/work-items/api/work-items-api";
import { detailEntryOf } from "@/client/features/work-items/lib/investigation-result";

/**
 * 一覧の行と ⌘K の検索の結果が開く、詳細の行き先。どのタブへ向けるかは `detailEntryOf` が決める。
 *
 * @param item 行のタスク。
 * @returns ルーターの行き先。
 */
export function rowTarget(item: WorkItemSummary) {
  switch (detailEntryOf(item)) {
    case "runs":
      return linkOptions({ to: "/items/$id/runs", params: { id: item.id } });
    case "result":
      return linkOptions({ to: "/items/$id/result", params: { id: item.id } });
    case "description":
      return linkOptions({ to: "/items/$id", params: { id: item.id } });
  }
}
