import { type ListTab, type TabItem, tabOfItem } from "@/client/lib/list-tabs";

/**
 * 状態のラベルの強さ。色ではなく、塗りで分ける(docs/ui/principles.md の「色」)。
 *
 * - `call`: 次に動くのは人。文字の色で塗る
 * - `live`: 次に動くのはファクトリー。枠線だけにする
 * - `quiet`: 誰も動かない(終わったか、止めた)。控えめな地にする
 */
export type StatusTone = "call" | "live" | "quiet";

const TONE_OF_TAB = {
  attention: "call",
  auto: "live",
  held: "quiet",
  done: "quiet",
} as const satisfies Record<ListTab, StatusTone>;

/**
 * 状態のラベルの強さを決める。
 *
 * 状態の名前だけでは決めない。同じ「確認待ち」でも、指摘の修正を待っている間は、人の出番ではないため。
 * 人の出番かは、一覧のタブと同じ決め方にする(`tabOfItem`)。一覧の「要対応」とラベルが、食い違わないようにするため。
 *
 * @param item 項目が並ぶタブを決める材料。
 */
export function statusToneOf(item: TabItem): StatusTone {
  return TONE_OF_TAB[tabOfItem(item)];
}
