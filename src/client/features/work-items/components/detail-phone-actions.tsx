import { ClipboardCheckIcon, InfoIcon } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { BottomSheet } from "@/client/components/bottom-sheet";
import { FloatingActions } from "@/client/components/floating-actions";
import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import { ActionButtons } from "@/client/features/work-items/components/detail-actions";
import {
  type FloatingDecision,
  useFloatingDecision,
} from "@/client/features/work-items/components/floating-decision";
import type { ActionControl } from "@/client/features/work-items/hooks/use-item-action";
import type { ItemAction } from "@/client/features/work-items/lib/item-actions";
import { usePhoneWidth } from "@/client/hooks/use-phone-width";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { afterPaint } from "@/client/lib/after-paint";
import {
  FLOATING_BUTTON,
  FLOATING_SURFACE,
} from "@/client/lib/floating-surface";
import { focusMainHeadingIfLost } from "@/client/lib/main-content";
import {
  HEIGHT_REVEAL,
  MOTION_BUTTON_TRANSITION,
  tapMotion,
} from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

// 幅ごと消えた姿。
const FOLDED = { width: 0, opacity: 0 } as const;

// 要件と設計の確認で、文書を読んでいる間だけ出すボタン。押すと、承認とやり直しを面に開く(`PhoneDecision`)。
// 幅ごと出入りさせ、左の「i」を飛ばさずに動かす。左の間は、並びの間を打ち消して中に持たせ、幅と一緒に消す。
function DecisionButton({
  decision: { label, onPress, pending },
  moves,
}: {
  decision: FloatingDecision;
  /** 現れるときに動かすか。 */
  moves: boolean;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const button = useRef<HTMLButtonElement>(null);
  // 読み進めて消えるボタンがフォーカスを持っていたら、見出しへ移す。
  // 持っていないときは、何もしない。読み上げの位置を、読んでいる所から先頭へ飛ばさないため。
  useLayoutEffect(() => {
    const leaving = button.current;
    return () => {
      if (document.activeElement === leaving) focusMainHeadingIfLost();
    };
  }, []);
  return (
    <m.div
      className="-ml-2 flex justify-end"
      initial={moves ? FOLDED : false}
      animate={{ width: "auto", opacity: 1 }}
      exit={FOLDED}
      transition={HEIGHT_REVEAL}
    >
      <div className="shrink-0 pl-2">
        <Button
          asChild
          size="sm"
          className={cn("relative", FLOATING_BUTTON, MOTION_BUTTON_TRANSITION)}
        >
          <m.button
            ref={button}
            type="button"
            aria-haspopup="dialog"
            aria-busy={pending || undefined}
            onClick={(event) => onPress(event.currentTarget)}
            {...tapMotion(reduceMotion)}
          >
            <PendingLabel pending={pending} pendingText="承認中">
              <ClipboardCheckIcon className="size-[18px]" />
              {label}
            </PendingLabel>
          </m.button>
        </Button>
      </div>
    </m.div>
  );
}

/**
 * スマホの幅の詳細で、下の帯の上に浮かせる操作と、そこから開く属性の面。ほかの幅では何も出さない。
 *
 * 操作は、属性を開く「i」と、主な操作を1つまで置く。
 * 要件か設計の確認を待つ間は、主な操作の代わりに、決めるためのボタンを置く。その間は、進める操作がない(`hidesResume`)。
 *
 * 塗るのは、主な操作の1つだけにする。何をすればよいかが、見ただけで分かるようにするため。
 */
export function DetailPhoneActions({
  actions,
  controls,
  groupRef,
  properties,
}: {
  /** 浮かせる主な操作。1つまで(`splitActionsForPhone`)。 */
  actions: readonly ItemAction[];
  controls: Readonly<Record<ItemAction, ActionControl>>;
  groupRef: RefObject<HTMLDivElement | null>;
  /** 属性の並び(`DetailProperties`)。 */
  properties: ReactNode;
}) {
  const reduceMotion = usePrefersReducedMotion();
  const onPhone = usePhoneWidth();
  const decision = useFloatingDecision();
  const [factsOpen, setFactsOpen] = useState(false);
  // 画面を描き終えたか。開いたときからあるボタンは、動かさずに出すため。
  const [painted, setPainted] = useState(false);
  useEffect(() => afterPaint(() => setPainted(true)), []);
  if (!onPhone) return null;
  return (
    <>
      <FloatingActions label="このタスクの操作" joinsBar>
        <m.button
          type="button"
          aria-label="項目を見る"
          aria-haspopup="dialog"
          onClick={() => setFactsOpen(true)}
          className={cn(
            FLOATING_SURFACE,
            "grid size-[2.875rem] place-items-center outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            // 幅の狭い iPhone では、縮んだ帯の隣に、右のボタンと並ばない。上へ少し戻すと、また出る。
            // 場所ごと消す。見えないまま残すと、幅 320px で、縮んだ帯を覆って押せなくなる。
            "max-[24rem]:in-[:root:has([data-bottom-bar][data-small])]:has-[~*_button]:hidden",
          )}
          {...tapMotion(reduceMotion)}
        >
          <InfoIcon className="size-5" />
        </m.button>
        <AnimatePresence>
          {decision !== null && (
            <DecisionButton
              key="decision"
              decision={decision}
              moves={painted}
            />
          )}
        </AnimatePresence>
        <ActionButtons
          actions={actions}
          controls={controls}
          floating
          groupRef={groupRef}
        />
      </FloatingActions>
      <BottomSheet open={factsOpen} onOpenChange={setFactsOpen} title="項目">
        {properties}
      </BottomSheet>
    </>
  );
}
