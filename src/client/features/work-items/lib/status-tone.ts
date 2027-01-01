import type { SectionItem } from "@/client/features/work-items/lib/detail-section-item";
import { type SectionId, sectionOf } from "@/shared/work-item-sections";

/**
 * 状態のラベルの強さ。色ではなく、塗りで分ける(docs/ui/principles.md の「色」)。
 *
 * - `call`: 次に動くのは人。文字の色で塗る
 * - `live`: 次に動くのはファクトリー。枠線だけにする
 * - `quiet`: 誰も動かない(終わったか、止めた)。控えめな地にする
 */
export type StatusTone = "call" | "live" | "quiet";

const TONE_OF_SECTION = {
  awaiting_input: "call",
  failed: "call",
  in_review: "call",
  paused: "call",
  // この2つには、人が決めるタスクだけが入る(`sectionOf`)。待つだけのタスクは、`waiting` に入る。
  merge_checking: "call",
  awaiting_children: "call",
  running: "live",
  waiting: "live",
  todo: "live",
  on_hold: "quiet",
} as const satisfies Record<SectionId, StatusTone>;

/**
 * 状態のラベルの強さを決める。
 *
 * 状態の名前だけでは決めない。同じ「確認待ち」でも、指摘の修正を待っている間は、人の出番ではないため。
 * 承認したか「再開」を押した一時停止も、続きを始めるのはファクトリーなので、人の出番ではない。
 *
 * @param item 次に動くのが誰かを決める材料。
 * @param run 今の実行。なければ undefined。
 */
export function statusToneOf(
  item: SectionItem,
  run: { readonly resumeRequested: boolean } | undefined,
): StatusTone {
  if (item.status === "paused" && run?.resumeRequested === true) return "live";
  const section = sectionOf(item);
  return section === undefined ? "quiet" : TONE_OF_SECTION[section];
}
