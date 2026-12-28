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

// タスクを、それだけで見たときの区分(`sectionOf`)の印。`show` の状態の値が使う。
const SECTION_MARKS: Record<SectionId, MarkKind> = {
  awaiting_input: "attention",
  failed: "failed",
  in_review: "attention",
  paused: "idle",
  // この2つには、人が決めるタスクだけが入る。待つだけのタスクは、`waiting` に入る。
  merge_checking: "attention",
  awaiting_children: "attention",
  running: "running",
  waiting: "running",
  todo: "idle",
  on_hold: "idle",
};

/**
 * タスクの状態の印を決める。
 *
 * 終わったタスクは、完了を `✓`、中止を `-` とする。ほかは、人の手が要るものを `!`、失敗を `✗`、ファクトリーが進めているものを `›`、待っているだけのものを `-` とする。
 *
 * @param item タスクの状態と、指摘の修正か、ファクトリーが PR を進めるのを待っているかと、マージの後の問題と、サブタスクの進み具合。待っていれば、確認待ちでも、ファクトリーが進めているものの印にする。マージの後の問題を省くと、CI を待つだけのタスクとみなす。着手待ちのタスクは、CI などを待っていても、着手待ちの印にする。
 */
export function statusMarkOf(item: Parameters<typeof sectionOf>[0]): MarkKind {
  const section = sectionOf(item);
  if (section !== undefined) return SECTION_MARKS[section];
  return item.status === "done" ? "done" : "idle";
}
