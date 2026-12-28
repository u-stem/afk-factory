import type { DetailTab } from "@/client/features/work-items/lib/investigation-result";

/** スマホの幅で、属性の一覧を開く操作の名前。 */
export const FACTS_LABEL = "項目を見る";

/**
 * 決める操作の帯(`DecisionBar`)が出る画面かを決める。
 *
 * 出ている間は、下に浮かせる操作を隠すので、属性は「…」のメニューから開く。
 *
 * @param tab 開いているタブ。
 * @param gate 要件か設計の確認を待っている実行。なければ undefined。
 * @param ciFiles 「ワークフローの変更」の節に出すもの。出さないときは null。
 */
export function showsDecisionBar(
  tab: DetailTab,
  gate: object | undefined,
  ciFiles: object | null,
): boolean {
  return tab === "runs" && (gate !== undefined || ciFiles !== null);
}
