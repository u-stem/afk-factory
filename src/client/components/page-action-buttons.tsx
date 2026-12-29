import type { LucideIcon } from "lucide-react";
import { m } from "motion/react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { FLOATING_SURFACE } from "@/client/lib/floating-surface";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/** 詳細の画面の操作1つ。 */
export type PageAction = {
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** 下に浮かせるときに塗るか。画面の目的にあたる操作だけ、真にする。 */
  readonly primary: boolean;
  /** この操作が終わるのを待っているか。待つ間は、並びのどのボタンも押せない。 */
  readonly busy: boolean;
  /** このボタンだけを、押せない見た目にするか。 */
  readonly disabled: boolean;
  /** 回る印を出すか。速い応答で一瞬だけ出ないように、待ちが少し続いたときだけ真にする。 */
  readonly pending: boolean;
  /** 回る印に添える読み上げの文。省くと「処理中」。 */
  readonly pendingText?: string;
  readonly onPress: () => void;
};

// 下に浮かせるボタン。主な操作だけを塗り、ほかは、帯と同じ半透明の面に載せる。
const FLOATING_BUTTON =
  "h-[2.875rem] gap-2 rounded-full px-[1.125rem] text-read font-semibold shadow-lg has-[>svg]:px-[1.125rem]";

/**
 * 詳細の画面の、操作のボタンの並び。広い幅では上の帯の右に、スマホの幅では下の帯の上に置く。
 *
 * どれかを待っている間は、どのボタンも押せない見た目にし、フォーカスは残す。
 * 下に浮かせるときは、先頭の操作を、親指にいちばん近い右端へ置く。
 *
 * @param props.actions 操作。先頭が、主な操作である。
 * @param props.floating 下に浮かせるか。
 */
export function PageActionButtons({
  actions,
  floating = false,
}: {
  actions: readonly PageAction[];
  floating?: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const waiting = actions.some(({ busy }) => busy);
  const [main] = actions;
  return (floating ? actions.toReversed() : actions).map((action) => {
    const { id, label, icon: Icon, primary, busy, pending, onPress } = action;
    const { pendingText = "処理中" } = action;
    const disabled = waiting || action.disabled;
    const filled = floating && primary;
    return (
      <Button
        key={id}
        asChild
        variant={filled ? "default" : action === main ? "outline" : "ghost"}
        size="sm"
        className={cn(
          "relative text-note",
          floating && FLOATING_BUTTON,
          floating && !filled && FLOATING_SURFACE,
          "aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
          MOTION_BUTTON_TRANSITION,
        )}
      >
        <m.button
          type="button"
          onClick={disabled ? undefined : onPress}
          aria-disabled={disabled || undefined}
          aria-busy={busy || undefined}
          {...(disabled ? {} : tapMotion(reduceMotion))}
        >
          <PendingLabel pending={pending} pendingText={pendingText}>
            <Icon
              className={
                floating ? "size-[18px]" : "size-3.5 text-muted-foreground"
              }
            />
            {label}
          </PendingLabel>
        </m.button>
      </Button>
    );
  });
}
