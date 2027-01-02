import { InfoIcon } from "lucide-react";
import { m } from "motion/react";
import type { ReactNode, RefObject } from "react";

import { BottomSheet } from "@/client/components/bottom-sheet";
import { FloatingActions } from "@/client/components/floating-actions";
import { ActionButtons } from "@/client/features/work-items/components/detail-actions";
import type { ActionControl } from "@/client/features/work-items/hooks/use-item-action";
import { FACTS_LABEL } from "@/client/features/work-items/lib/detail-facts";
import type { ItemAction } from "@/client/features/work-items/lib/item-actions";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { FLOATING_SURFACE } from "@/client/lib/floating-surface";
import { tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * スマホの幅の詳細で、下の帯の上に浮かせる操作と、そこから開く属性の面。ほかの幅では何も出さない。
 *
 * 操作は、属性を開く「i」と、主な操作を1つまで置く。
 *
 * 塗るのは、主な操作の1つだけにする。何をすればよいかが、見ただけで分かるようにするため。
 */
export function DetailPhoneActions({
  actions,
  controls,
  groupRef,
  properties,
  factsOpen,
  onFactsOpenChange,
}: {
  /** 浮かせる主な操作。1つまで(`splitActionsForPhone`)。 */
  actions: readonly ItemAction[];
  controls: Readonly<Record<ItemAction, ActionControl>>;
  groupRef: RefObject<HTMLDivElement | null>;
  /** 属性の並び(`DetailProperties`)。 */
  properties: ReactNode;
  /** 属性の面を開いているか。上の帯のメニューからも開くので、画面が持つ。 */
  factsOpen: boolean;
  onFactsOpenChange: (open: boolean) => void;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const onPhone = usePhoneWidth();
  if (!onPhone) return null;
  return (
    <>
      <FloatingActions label="このタスクの操作" joinsBar>
        <m.button
          type="button"
          aria-label={FACTS_LABEL}
          aria-haspopup="dialog"
          onClick={() => onFactsOpenChange(true)}
          className={cn(
            FLOATING_SURFACE,
            "grid size-[2.875rem] place-items-center outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            // 幅の狭い iPhone では、縮んだ帯の隣に、主な操作と並ばない。上へ少し戻すと、また出る。
            // 場所ごと消す。見えないまま残すと、幅 320px で、縮んだ帯を覆って押せなくなる。
            actions.length > 0 &&
              "max-[24rem]:in-[:root:has([data-bottom-bar][data-small])]:hidden",
          )}
          {...tapMotion(reduceMotion)}
        >
          <InfoIcon className="size-5" />
        </m.button>
        <ActionButtons
          actions={actions}
          controls={controls}
          floating
          groupRef={groupRef}
        />
      </FloatingActions>
      <BottomSheet
        open={factsOpen}
        onOpenChange={onFactsOpenChange}
        title="項目"
      >
        {properties}
      </BottomSheet>
    </>
  );
}
