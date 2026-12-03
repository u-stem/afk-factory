import { PlusIcon } from "lucide-react";
import { m } from "motion/react";

import { Button } from "@/client/components/ui/button";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 作業項目の追加のダイアログを開くボタン。作業項目の一覧の見出しの右に置く。
 *
 * 全体の一覧(`/`)と、プロダクトのページの作業項目のタブの両方で使う。
 */
export function AddWorkItemButton() {
  const { setOpen } = useAddWorkItemDialog();
  const reduceMotion = usePrefersReducedMotion();
  return (
    // 狭い幅では、アイコンだけにする。説明文が狭い幅に押し込まれて、半端な位置で折れるのを避けるため。
    // 名前は sr-only の文字で保ち、aria-label は重ねない。
    <Button
      asChild
      className={cn(
        "@max-md:size-9 @max-md:has-[>svg]:px-0",
        MOTION_BUTTON_TRANSITION,
      )}
    >
      <m.button
        type="button"
        onClick={() => setOpen(true)}
        {...tapMotion(reduceMotion)}
      >
        <PlusIcon />
        <span className="@max-md:sr-only">項目を追加</span>
      </m.button>
    </Button>
  );
}
