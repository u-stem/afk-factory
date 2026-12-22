import { cn } from "@/client/lib/utils";

/** 選択欄(`SelectTrigger`)と同じ見た目の引き金。選択欄の部品を使わずに、同じ並びに置く引き金が使う。 */
export const SELECT_TRIGGER_CLASS = cn(
  "flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none",
  "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
  "aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40",
  "dark:bg-input/30 dark:hover:bg-input/50",
);
