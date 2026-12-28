import type { LucideIcon } from "lucide-react";
import { m } from "motion/react";
import type { ReactNode } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { useOnPhone } from "@/client/components/phone-mode";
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
 * 文の形にしないのは、ボタンと分からないため。
 * `icon` は、文の前に控えめな色で置く。待ちの表示(`PendingLabel`)は、アイコンと文の両方に重ねる。
 * 待ちを示すボタンは、`pending` と一緒に、読み上げに足す文 `pendingText`(「確かめ中」など)を渡す。待たないボタンは、どちらも渡さない。
 * スマホの画面では、何も出さない。プロダクトと定期の確認の設定を変える操作は、どれも、スマホの入口が断るためである。
 * `data-*` の属性は、そのまま `button` に渡す(フォーカスを移す先の目印など)。
 */
export function RowActionButton({
  size,
  icon: Icon,
  children,
  onClick,
  "aria-label": ariaLabel,
  "aria-busy": ariaBusy,
  pending = false,
  // 待たないボタンは文を渡さない。読み上げに出るのは `pending` のあいだだけで、そのときは型が文を求める。
  pendingText = "",
  ...data
}: {
  size: "sm" | "xs";
  icon?: LucideIcon;
  children: ReactNode;
  onClick: () => void;
  "aria-label": string;
  "aria-busy"?: true | undefined;
  [dataAttribute: `data-${string}`]: string;
} & (
  | { pending?: undefined; pendingText?: undefined }
  | { pending: boolean; pendingText: string }
)) {
  const reduceMotion = usePrefersReducedMotion();
  if (useOnPhone()) return null;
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
        <PendingLabel pending={pending} pendingText={pendingText}>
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
