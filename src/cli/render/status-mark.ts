import type { MarkKind } from "@/cli/lib/style";
import { type SectionId, sectionOf } from "@/shared/work-item-sections";
import type { WorkSectionId } from "@/shared/work-rows";
import type { WorkStateMark } from "@/shared/work-state";

/** `list` の見出しの印。人の手が要るものは `!`、ファクトリーが進めているものは `›`、待っているだけのものは `-` である。 */
export const WORK_SECTION_MARKS = {
  turn: "attention",
  live: "running",
  todo: "idle",
  held: "idle",
} as const satisfies Record<WorkSectionId, MarkKind>;

/** `list` の行の状態の印。見出しの印の決まりに、失敗の `✗` を足したものである。 */
export const WORK_STATE_MARKS = {
  running: "running",
  waiting: "idle",
  question: "attention",
  report: "attention",
  conflict: "attention",
  failed: "failed",
  paused: "idle",
  held: "idle",
} as const satisfies Record<WorkStateMark, MarkKind>;

// 項目を、それだけで置く区切りの印。`show` の状態の値が使う。
const SECTION_MARKS: Record<SectionId, MarkKind> = {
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
 * 終わった項目は、完了を `✓`、中止を `-` とする。ほかは、人の手が要るものを `!`、失敗を `✗`、ファクトリーが進めているものを `›`、待っているだけのものを `-` とする。
 *
 * @param item 項目の状態と、指摘の修正か、ファクトリーが PR を進めるのを待っているかと、マージの後の問題と、サブ項目の進み具合。待っていれば、確認待ちでも、結果待ちの区切りの印にする。マージの後の問題を省くと、CI を待つだけの項目とみなす。着手待ちの項目は、CI などを待っていても、着手待ちの印にする。
 */
export function statusMarkOf(item: Parameters<typeof sectionOf>[0]): MarkKind {
  const section = sectionOf(item);
  if (section !== undefined) return SECTION_MARKS[section];
  return item.status === "done" ? "done" : "idle";
}
