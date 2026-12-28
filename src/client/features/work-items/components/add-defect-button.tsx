import { PlusIcon } from "lucide-react";
import { m } from "motion/react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import type { DefectButtonProps } from "@/client/features/work-items/components/report-view";
import { useAddDefectFromFinding } from "@/client/features/work-items/hooks/use-add-defect-from-finding";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

/**
 * 監査の指摘の後の「不具合のタスクを足す」。押すと、指摘をもとにした入力で、足すダイアログを開く(`useAddDefectFromFinding`)。
 *
 * 見た目は、改善案の「タスクを足す」と同じく、枠も地もない小さなボタンにする。
 * 元のタスクを読んでいる間は、押せない見た目と読み上げ(`aria-disabled`、`aria-busy`)にして、フォーカスは受けたまま残す。
 * 同じ名前のボタンが指摘ごとに並ぶので、読み上げには、指摘の見出し(`describedBy`)を添える。
 */
export function AddDefectButton({
  source,
  finding,
  findingNumber,
  describedBy,
}: DefectButtonProps) {
  const reduceMotion = usePrefersReducedMotion();
  const add = useAddDefectFromFinding(source, finding, findingNumber);
  return (
    <Button
      asChild
      variant="ghost"
      size="xs"
      className={cn(
        // 左の余白(px-1.5)の分だけ外へ出し、アイコンを本文の左端にそろえる。
        "relative mt-2 -ml-1.5 text-[13px] font-normal text-muted-foreground hover:text-foreground",
        // 押せない見た目のときは、ホバーで地の色を変えない。押せるように見えてしまうため。
        "aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground",
        MOTION_BUTTON_TRANSITION,
      )}
    >
      <m.button
        type="button"
        {...(add.loading ? {} : tapMotion(reduceMotion))}
        onClick={() => void add.start()}
        aria-describedby={describedBy}
        aria-busy={add.loading || undefined}
        aria-disabled={add.loading || undefined}
      >
        <PendingLabel pending={add.pending} pendingText="読み込み中">
          <PlusIcon aria-hidden="true" />
          不具合のタスクを足す
        </PendingLabel>
      </m.button>
    </Button>
  );
}
