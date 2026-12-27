import { MessageCircleIcon, XIcon } from "lucide-react";
import { m } from "motion/react";
import type { KeyboardEvent, Ref } from "react";

import { SwapIcon } from "@/client/components/swap-icon";
import { Button } from "@/client/components/ui/button";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 右下の丸いボタン。押すと枠を開き、開いている間は閉じる形のアイコンになる。
 *
 * 名前は、開閉によらず「アシスタントに聞く」にする。開閉は `aria-expanded` で伝える。
 * 狭い幅では、枠が下から全幅で出るので、開いている間は見えなくする。閉じるのは、枠の見出しのボタンである。
 * 塗りは、枠と同じ面の色にする。どの画面にも出るので、アクセント色にすると、画面の主な操作より目立つため。
 * 位置と大きさは、トーストを避ける値(`client/lib/toast-place.ts`)と、決める操作の帯がボタンの右に空ける幅(`DecisionActions`)と、詳細の右の欄の高さ(`work-item-detail-page.tsx`)に揃える。
 */
export function AssistantButton({
  ref,
  open,
  panelId,
  onClick,
  onKeyDown,
}: {
  ref: Ref<HTMLButtonElement>;
  open: boolean;
  panelId: string;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <Button
      asChild
      variant="ghost"
      size="icon"
      className={cn(
        "fixed right-6 bottom-6 z-40 size-12 rounded-full border border-border bg-popover shadow-lg hover:bg-muted dark:hover:bg-muted max-md:right-4 max-md:bottom-4",
        open && "max-md:invisible",
        MOTION_BUTTON_TRANSITION,
      )}
    >
      <m.button
        ref={ref}
        type="button"
        aria-label="アシスタントに聞く"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={onClick}
        onKeyDown={onKeyDown}
        {...tapMotion(reduceMotion)}
      >
        <SwapIcon
          swapKey={open ? "close" : "open"}
          icon={open ? XIcon : MessageCircleIcon}
          className="size-5"
        />
      </m.button>
    </Button>
  );
}
