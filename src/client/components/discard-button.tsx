import { AnimatePresence, m } from "motion/react";

import { Button } from "@/client/components/ui/button";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import {
  MOTION_BUTTON_TRANSITION,
  SELECTION_FADE,
  tapMotion,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 入力を捨てる「破棄」のボタン。下端の行に、保存の操作から離して置く。
 *
 * `visible` が false の間は出さない。出入りは、大きさと不透明度で動かす。
 */
export function DiscardButton({
  visible,
  disabled,
  onClick,
  className,
}: {
  visible: boolean;
  disabled: boolean;
  onClick: () => void;
  className?: string;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    // 消える「破棄」を流れから外す。右の文が、消え終わるのを待たずに滑り始められる。
    <AnimatePresence initial={false} mode="popLayout">
      {visible && (
        <Button
          asChild
          variant="ghost"
          disabled={disabled}
          onClick={onClick}
          className={cn(
            "shrink-0 text-muted-foreground",
            MOTION_BUTTON_TRANSITION,
            className,
          )}
        >
          <m.button
            type="button"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            // 消える間は押せないようにする。
            exit={{
              opacity: 0,
              // 動きを減らす設定では、一瞬で縮んで見えないよう、大きさを変えない。
              ...(reduceMotion ? {} : { scale: 0.96 }),
              pointerEvents: "none",
            }}
            transition={SELECTION_FADE}
            {...tapMotion(reduceMotion)}
          >
            破棄
          </m.button>
        </Button>
      )}
    </AnimatePresence>
  );
}
