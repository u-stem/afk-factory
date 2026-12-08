import { PlusIcon } from "lucide-react";
import { m } from "motion/react";

import { Button } from "@/client/components/ui/button";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 作業項目の追加のダイアログを開くボタン。作業項目の一覧の、上の帯の右に置く。
 *
 * 全体の一覧(`/`)と、プロダクトのページの両方で使う。帯のほかのボタンと高さを揃え、主な操作として塗る。
 */
export function AddWorkItemButton() {
  const { setOpen } = useAddWorkItemDialog();
  const reduceMotion = usePrefersReducedMotion();
  return (
    // 狭い幅(sm 未満)では、帯の「編集…」と同じく、アイコンだけにする。
    // 名前は sr-only の文字で保ち、aria-label は重ねない。
    <Button
      asChild
      size="sm"
      className={cn(
        "text-[13px] max-sm:size-8 max-sm:has-[>svg]:px-0",
        MOTION_BUTTON_TRANSITION,
      )}
    >
      <m.button
        type="button"
        onClick={() => setOpen(true)}
        {...tapMotion(reduceMotion)}
      >
        <PlusIcon className="size-3.5" />
        <span className="max-sm:sr-only">項目を追加…</span>
      </m.button>
    </Button>
  );
}
