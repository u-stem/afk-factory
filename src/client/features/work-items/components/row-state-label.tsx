import {
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CirclePauseIcon,
  CircleSlashIcon,
  GitMergeConflictIcon,
  HandIcon,
  LoaderCircleIcon,
  type LucideIcon,
  MessageCircleQuestionIcon,
  SearchCheckIcon,
} from "lucide-react";

import type { RowState } from "@/client/features/work-items/lib/row-view";
import { cn } from "@/client/lib/utils";

// 状態のアイコン。`tone` は、アイコンと文字の色の付け方である。
// アクセント色は、人が動くところだけに付ける。動いているものは文字の色、待つだけのものは控えめな色にする。
const MARKS = {
  running: { icon: LoaderCircleIcon, tone: "plain" },
  waiting: { icon: CircleDashedIcon, tone: "quiet" },
  question: { icon: MessageCircleQuestionIcon, tone: "call" },
  report: { icon: SearchCheckIcon, tone: "call" },
  conflict: { icon: GitMergeConflictIcon, tone: "call" },
  failed: { icon: CircleAlertIcon, tone: "call" },
  paused: { icon: CirclePauseIcon, tone: "quiet" },
  held: { icon: HandIcon, tone: "quiet" },
  done: { icon: CircleCheckIcon, tone: "quiet" },
  canceled: { icon: CircleSlashIcon, tone: "quiet" },
} as const satisfies Record<
  RowState["mark"],
  { readonly icon: LucideIcon; readonly tone: "plain" | "quiet" | "call" }
>;

/** 一覧の行の、短い状態。アイコンは飾りで、読み上げは文字が担う。 */
export function RowStateLabel({ state }: { state: RowState }) {
  const { icon: Icon, tone } = MARKS[state.mark];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap",
        tone === "quiet" ? "text-muted-foreground" : "text-foreground",
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0",
          tone === "call" && "text-primary-text",
        )}
      />
      {state.label}
    </span>
  );
}
