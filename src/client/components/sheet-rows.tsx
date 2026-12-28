import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/client/lib/utils";

/** 下から出る面(`BottomSheet`)の中に並べる、押せる行の見た目。 */
export const SHEET_ROW =
  "flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-base outline-none active:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50";

/**
 * 面の中の、行のまとまり。`label` は、まとまりの上に出す見出しで、読み上げの名前にもなる。
 *
 * 1つだけを選ぶ並びでは、`role` を `radiogroup` にする。
 */
export function SheetRows({
  role = "group",
  label,
  children,
}: {
  role?: "group" | "radiogroup";
  label?: string;
  children: ReactNode;
}) {
  return (
    <div role={role} aria-label={label} className="grid py-1.5">
      {label !== undefined && (
        <p
          aria-hidden="true"
          className="px-3 pb-1 text-note text-muted-foreground"
        >
          {label}
        </p>
      )}
      {children}
    </div>
  );
}

/**
 * 面の中の、選べる行。印は、右端に出す(iOS の、選ぶ一覧と同じ)。
 *
 * `note` は、名前の下に添える、選ぶと何が起きるかの文である。
 */
export function SheetCheckRow({
  role,
  checked,
  disabled = false,
  note,
  onPress,
  children,
}: {
  role: "checkbox" | "radio";
  checked: boolean;
  disabled?: boolean;
  note?: string | undefined;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={checked}
      disabled={disabled}
      onClick={onPress}
      className={cn(
        SHEET_ROW,
        "justify-between disabled:opacity-50",
        note !== undefined && "py-2",
      )}
    >
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-2.5">{children}</span>
        {note !== undefined && (
          <span className="block text-sm text-pretty text-muted-foreground">
            {note}
          </span>
        )}
      </span>
      <CheckIcon
        aria-hidden="true"
        className={cn(
          "size-5 shrink-0 text-primary-text",
          !checked && "invisible",
        )}
      />
    </button>
  );
}
