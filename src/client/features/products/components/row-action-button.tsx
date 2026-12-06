import type { LucideIcon } from "lucide-react";
import { m } from "motion/react";
import type { ReactNode } from "react";

import { PendingLabel } from "@/client/components/form-feedback";
import { Button } from "@/client/components/ui/button";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// アイコンの大きさは、ボタンの文字の大きさに合わせる。
const ICON_SIZE = { sm: "size-3.5", xs: "size-3" } as const;

/**
 * 行の下の表示に置く、枠線付き(`outline`)の操作のボタン。
 *
 * 帯(`RowNotice`)には `sm` で、1行の小さな文(`RowStatusLine`)には `xs` で置く。
 * 文の形にしないのは、ボタンと分からないため。画面のボタンは、指の形のカーソルにならない。
 * `icon` は、文の前に控えめな色で置く。待ちの表示(`PendingLabel`)は、アイコンと文の両方に重ねる。
 * `data-*` の属性は、そのまま `button` に渡す(フォーカスを移す先の目印など)。
 */
export function RowActionButton({
  size,
  icon: Icon,
  pending = false,
  children,
  onClick,
  "aria-label": ariaLabel,
  "aria-busy": ariaBusy,
  ...data
}: {
  size: "sm" | "xs";
  icon?: LucideIcon;
  pending?: boolean;
  children: ReactNode;
  onClick: () => void;
  "aria-label": string;
  "aria-busy"?: true | undefined;
  [dataAttribute: `data-${string}`]: string;
}) {
  const reduceMotion = usePrefersReducedMotion();
  return (
    // 包む側の控えめな文字の色を受け継がないよう、文字の色を決める。
    <Button
      asChild
      variant="outline"
      size={size}
      className={cn("relative text-foreground", MOTION_BUTTON_TRANSITION)}
    >
      <m.button
        {...data}
        type="button"
        aria-label={ariaLabel}
        aria-busy={ariaBusy}
        onClick={onClick}
        {...tapMotion(reduceMotion)}
      >
        <PendingLabel pending={pending}>
          {Icon !== undefined && (
            <Icon
              aria-hidden="true"
              className={cn(ICON_SIZE[size], "text-muted-foreground")}
            />
          )}
          {children}
        </PendingLabel>
      </m.button>
    </Button>
  );
}
