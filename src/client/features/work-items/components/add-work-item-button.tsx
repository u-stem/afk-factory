import { PlusIcon } from "lucide-react";
import { m } from "motion/react";

import { Button } from "@/client/components/ui/button";
import { useAddWorkItemDialog } from "@/client/features/work-items/hooks/use-add-work-item-dialog";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { ROUND_ON_PHONE } from "@/client/lib/floating-surface";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * タスクの追加のダイアログを開くボタン。タスクの一覧の、上の帯の右に置く。
 *
 * 全体の一覧(`/`)と、プロダクトのページの両方で使う。帯のほかのボタンと高さを揃え、主な操作として塗る。
 * スマホの幅では、丸い面に「＋」だけを置く。塗るのは、画面で1つの主な操作(詳細の、下に浮かせる操作)だけにするため、塗らない。
 */
export function AddWorkItemButton() {
  const { setOpen } = useAddWorkItemDialog();
  const reduceMotion = usePrefersReducedMotion();
  return (
    <Button
      asChild
      size="sm"
      className={cn("text-[13px]", ROUND_ON_PHONE, MOTION_BUTTON_TRANSITION)}
    >
      <m.button
        type="button"
        onClick={() => setOpen(true)}
        {...tapMotion(reduceMotion)}
      >
        <PlusIcon className="size-3.5 max-md:size-5" />
        <span className="max-md:sr-only">タスクを追加</span>
      </m.button>
    </Button>
  );
}
