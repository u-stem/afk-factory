import { m } from "motion/react";
import type { ReactNode } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import type { ActionControl } from "@/client/features/work-items/hooks/use-item-action";
import { acceptsActionClick } from "@/client/features/work-items/lib/item-actions";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 詳細の知らせの枠の、操作のボタン。
 *
 * 枠が出ていく間(`present` が偽)は、押しても何もしない。二度目の要求が断られ、「今はできない」と知らせてしまうため。
 * ダブルクリックの2回目も受け付けない(`acceptsActionClick`)。`disabled` にはしない。押せない見た目に替わるのを避けるため。
 * 知らせの枠は、画面を開いたときからあるものも、後から現れたものも、ボタンを入れ替えない。到着の守りは要らない。
 *
 * @param props `control` は、押したときに始める操作。`present` は、枠が残っているか。`pendingText` は、送っている間の文字。子は、ボタンの名前。
 */
export function NoticeActionButton({
  control,
  present,
  pendingText,
  children,
}: {
  control: ActionControl;
  present: boolean;
  pendingText: string;
  children: ReactNode;
}) {
  const reduceMotion = usePrefersReducedMotion();
  return (
    <Button
      asChild
      variant="outline"
      size="sm"
      className={cn(
        "relative",
        MOTION_BUTTON_TRANSITION,
        !present && "pointer-events-none",
      )}
    >
      <m.button
        type="button"
        onClick={(event) => {
          if (!present || !acceptsActionClick(event.detail, Infinity)) return;
          void control.start();
        }}
        aria-disabled={!present || undefined}
        // 消えていく間のボタンは、フォーカスを持てないものとして扱う(`cannotHoldFocus`)。
        data-leaving={!present || undefined}
        aria-busy={control.saving || undefined}
        {...tapMotion(reduceMotion)}
      >
        <PendingLabel pending={control.pending} pendingText={pendingText}>
          {children}
        </PendingLabel>
      </m.button>
    </Button>
  );
}
