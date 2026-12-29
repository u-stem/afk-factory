import type { ReactNode } from "react";

/** スマホの幅で、詳細の見出しの下に並べる札の見た目。 */
export const FACT_CHIP =
  "inline-flex h-8 items-center gap-1 rounded-full bg-muted px-3 text-label font-medium whitespace-nowrap tabular-nums";

/** 押せる札に足す見た目。押せる範囲を、見た目の上下へ 6px ずつ、指で押せる高さ(44px)まで広げる。 */
export const PRESSABLE_FACT_CHIP =
  "relative outline-none before:absolute before:-inset-y-1.5 before:inset-x-0 focus-visible:ring-[3px] focus-visible:ring-ring/50 active:bg-accent";

/**
 * 札の並び。中には `FactChip` か、押せる札を入れた `li` を置く。
 *
 * @param label 並びの、読み上げの名前。
 */
export function FactChips({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <ul aria-label={label} className="flex flex-wrap gap-x-1.5 gap-y-2">
      {children}
    </ul>
  );
}

/** 押せない札。 */
export function FactChip({ children }: { children: ReactNode }) {
  return (
    <li>
      <span className={FACT_CHIP}>{children}</span>
    </li>
  );
}
