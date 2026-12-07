import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";

// null は、画面から作った項目。属性の欄に行を出さない。
// 項目の大半は画面から作るので、毎回「画面」と出すと、ほかの行より目立つ情報にならないため。
const LABELS: Record<WorkItemDetail["source"], string | null> = {
  ui: null,
  mcp: "MCP",
  cli: "CLI",
};

/**
 * 属性の「追加元」に出す文字を決める。
 *
 * @param source 項目を作った入口。
 * @returns 画面以外から作った項目の入口の名前。画面から作った項目は、行を出さないので null。
 */
export function sourceLabel(source: WorkItemDetail["source"]): string | null {
  return LABELS[source];
}
