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
  running: "running",
  review_waiting: "running",
  merge_checking: "running",
  awaiting_children: "running",
  todo: "idle",
  scheduled: "idle",
  on_hold: "idle",
};

/**
 * 作業項目の状態の印を決める。
 *
 * 終わった項目は、完了を `✓`、中止を `-` とする。ほかは、置かれる区切りの印である(`SECTION_MARKS`)。
 *
 * @param item 項目の状態と、指摘の修正か、ファクトリーが PR を進めるのを待っているか。待っていれば、確認待ちでも、レビュー・修正待ちの区切りの印にする。
 */
export function statusMarkOf(item: Parameters<typeof sectionOf>[0]): MarkKind {
  const section = sectionOf(item);
  if (section !== undefined) return SECTION_MARKS[section];
  return item.status === "done" ? "done" : "idle";
}
