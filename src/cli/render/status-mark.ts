import type { MarkKind } from "@/cli/lib/style";
import { type SectionId, sectionOf } from "@/shared/work-item-sections";

/**
 * 区切りの見出しの印。人の手が要るものは `!`、失敗は `✗`、ファクトリーが進めているものは `›`、待っているだけのものは `-` である。
 *
 * `list` の見出しと、`show` の状態の値が、同じ対応を使う。
 */
export const SECTION_MARKS: Record<SectionId, MarkKind> = {
  awaiting_input: "attention",
  failed: "failed",
  in_review: "attention",
  paused: "idle",
  // この2つの区切りには、人が決める項目だけが並ぶ。待つだけの項目は、結果待ちに並ぶ(`sectionOf`)。
  merge_checking: "attention",
  awaiting_children: "attention",
  running: "running",
  waiting: "running",
  todo: "idle",
  scheduled: "idle",
  on_hold: "idle",
};

/**
 * 作業項目の状態の印を決める。
 *
 * 終わった項目は、完了を `✓`、中止を `-` とする。ほかは、置かれる区切りの印である(`SECTION_MARKS`)。
 *
 * @param item 項目の状態と、指摘の修正か、ファクトリーが PR を進めるのを待っているかと、マージの後の問題と、サブ項目の進み具合。待っていれば、確認待ちでも、結果待ちの区切りの印にする。マージの後の問題を省くと、CI を待つだけの項目とみなす。着手待ちの項目は、CI などを待っていても、着手待ちの印にする。
 */
export function statusMarkOf(item: Parameters<typeof sectionOf>[0]): MarkKind {
  const section = sectionOf(item);
  if (section !== undefined) return SECTION_MARKS[section];
  return item.status === "done" ? "done" : "idle";
}
