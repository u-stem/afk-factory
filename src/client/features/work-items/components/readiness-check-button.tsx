import { m } from "motion/react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import { READINESS_TEXTS } from "@/client/features/work-items/lib/readiness-check";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 足す前の確かめを始めるボタン。下端の行の、保存の操作の左に置く。
 *
 * 主な操作ではないので、枠線だけの見た目にする(`outline`)。
 * 確かめている間は、押せない見た目と読み上げ(`aria-disabled`、`aria-busy`)にする。フォーカスは受けたまま残す。
 * 確かめが少し続いたら、文字の代わりに回る印を出す(`PendingLabel`)。
 *
 * @param checking 確かめの途中か。
 * @param pending 確かめが少し続いたか。
 * @param onCheck 押したときに呼ぶ。確かめの途中は呼ばない。
 * @param className 置く行に合わせて足すクラス。
 */
export function ReadinessCheckButton({
  checking,
  pending,
  onCheck,
  className,
}: {
  checking: boolean;
  pending: boolean;
  onCheck: () => void;
  className?: string;
}) {
  const reduceMotion = usePrefersReducedMotion();

  return (
    <Button
      asChild
      variant="outline"
      className={cn(
        // 押せない見た目のときは、ホバーで地の色を変えない。押せるように見えてしまうため。
        "relative shrink-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-background dark:aria-disabled:hover:bg-input/30",
        MOTION_BUTTON_TRANSITION,
        className,
      )}
    >
      <m.button
        type="button"
        {...(checking ? {} : tapMotion(reduceMotion))}
        onClick={() => {
          if (!checking) onCheck();
        }}
        aria-busy={checking || undefined}
        aria-disabled={checking || undefined}
      >
        <PendingLabel pending={pending} pendingText={READINESS_TEXTS.pending}>
          {READINESS_TEXTS.button}
        </PendingLabel>
      </m.button>
    </Button>
  );
}
