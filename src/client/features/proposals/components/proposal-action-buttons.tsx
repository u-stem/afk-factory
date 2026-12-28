import {
  CircleSlashIcon,
  type LucideIcon,
  PlusIcon,
  Undo2Icon,
} from "lucide-react";
import { m } from "motion/react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import type { ProposalActionControl } from "@/client/features/proposals/hooks/use-proposal-actions";
import {
  PROPOSAL_ACTION_LABELS,
  type ProposalAction,
} from "@/client/features/proposals/lib/proposal-actions";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { FLOATING_SURFACE } from "@/client/lib/floating-surface";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/** 操作のアイコン。ボタンと、コマンドパレットが使う。 */
export const PROPOSAL_ACTION_ICONS = {
  make: PlusIcon,
  dismiss: CircleSlashIcon,
  reopen: Undo2Icon,
} as const satisfies Record<ProposalAction, LucideIcon>;

// 下に浮かせるボタン。主な操作だけを塗り、ほかは、帯と同じ半透明の面に載せる。
const FLOATING_BUTTON =
  "h-[2.875rem] gap-2 rounded-full px-[1.125rem] text-read font-semibold shadow-lg has-[>svg]:px-[1.125rem]";

/**
 * 改善案の詳細の、操作のボタンの並び。広い幅では上の帯の右に、スマホの幅では下の帯の上に置く。
 *
 * どれかを待っている間は、どのボタンも押せない見た目にし、フォーカスは残す。
 * 下に浮かせるときは、主な操作を、親指にいちばん近い右端へ置く。
 *
 * @param props.actions 操作。先頭が、主な操作である。
 * @param props.floating 下に浮かせるか。
 */
export function ProposalActionButtons({
  actions,
  control,
  floating = false,
}: {
  actions: readonly ProposalAction[];
  control: ProposalActionControl;
  floating?: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const busy = control.running !== undefined;
  const [main] = actions;
  return (floating ? actions.toReversed() : actions).map((action) => {
    const Icon = PROPOSAL_ACTION_ICONS[action];
    const filled = floating && action === "make";
    return (
      <Button
        key={action}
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
          onClick={() => void control.start(action)}
          aria-disabled={busy || undefined}
          aria-busy={control.running === action || undefined}
          {...(busy ? {} : tapMotion(reduceMotion))}
        >
          <PendingLabel
            pending={control.pending && control.running === action}
            pendingText="処理中"
          >
            <Icon
              className={
                floating ? "size-[18px]" : "size-3.5 text-muted-foreground"
              }
            />
            {PROPOSAL_ACTION_LABELS[action]}
          </PendingLabel>
        </m.button>
      </Button>
    );
  });
}
