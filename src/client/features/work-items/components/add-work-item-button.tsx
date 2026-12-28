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
 * スマホの幅では出さない。下の帯の「追加」(`bottom-bar.tsx`)が代わりになる。
 */
export function AddWorkItemButton() {
  const { setOpen } = useAddWorkItemDialog();
  const reduceMotion = usePrefersReducedMotion();
  return (
    <Button
      asChild
      size="sm"
      className={cn("text-[13px] max-md:hidden", MOTION_BUTTON_TRANSITION)}
    >
      <m.button
        type="button"
        onClick={() => setOpen(true)}
        {...tapMotion(reduceMotion)}
      >
        <PlusIcon className="size-3.5" />
        項目を追加
      </m.button>
    </Button>
  );
}
