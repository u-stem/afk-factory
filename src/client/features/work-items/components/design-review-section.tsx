import { m, useIsPresent } from "motion/react";
import { useId } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import { DesignContent } from "@/client/features/work-items/components/design-view";
import { useDesignApproval } from "@/client/features/work-items/hooks/use-design-approval";
import {
  approvalEffectOf,
  type DesignGate,
} from "@/client/features/work-items/lib/design-review";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import {
  DESIGN_APPROVE_LABEL,
  DESIGN_REDO_LABEL,
  DESIGN_REVIEW_HEADING,
} from "@/shared/design-text";

/**
 * 状況のタブの「設計の確認」の節。設計の門で止めた実行の設計を、開いて出し、最後に「この設計で進める」を置く。
 *
 * 知らせの帯の下、回の並びの上に置く。知らせの帯には操作を置かない(docs/ui/detail.md の「知らせの帯」)。
 * 「この設計で進める」は、設計を読んでから押す順にするため、節の最後に置く。送るのは、画面が見せている設計の指紋である。
 * 押すと、承認して再開を求める。節は、読み直しで消え、回の「設計」の行に、承認した時刻が出る。
 * 決まっていない点があるときは、ボタンの上に、承認が設計の勧めを受け入れることになる1行を添える(`approvalEffectOf`)。
 * 直してほしい点があるときは、承認の隣の「設計をやり直す」で、注文を添えて、設計を書き直させる(`DesignRedoDialog`)。
 * このボタンは、やり直しの上限に達していれば(`design.redoable` が偽)、出さない。ボタンは、承認が主で、やり直しは副である。
 * 設計を退けるときは、作業項目を中止する。
 * 出ていく間は、触れなくする(`inert`)。押したボタンが消える前に、フォーカスが行き場を失ったと分かるようにするため。
 *
 * @param props `itemId` は作業項目の ID。`gate` は、止めた実行と、その設計(`designGateOf`)。`onRedo` は、「設計をやり直す」を押したときに、ダイアログを開く関数。
 */
export function DesignReviewSection({
  itemId,
  gate,
  onRedo,
}: {
  itemId: string;
  gate: DesignGate<{ readonly id: string }>;
  onRedo: () => void;
}) {
  const headingId = useId();
  const present = useIsPresent();
  const reduceMotion = usePrefersReducedMotion();
  const { design } = gate;
  const effect = approvalEffectOf(design);
  const approval = useDesignApproval(
    itemId,
    gate.run.id,
    design.digest,
    present,
  );
  return (
    // 回の並びとの間(pb-9)は、高さが動く箱の中に持たせる。知らせの帯と同じ。
    <section
      aria-labelledby={headingId}
      aria-hidden={present ? undefined : true}
      inert={!present}
      className="pb-9"
    >
      <h2 id={headingId} className="text-sm font-medium">
        {DESIGN_REVIEW_HEADING}
      </h2>
      <div className="mt-2">
        <DesignContent design={design} />
      </div>
      <div className="mt-4">
        {effect === undefined ? null : (
          <p className="mb-3 text-sm text-muted-foreground">{effect}</p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild className={cn("relative", MOTION_BUTTON_TRANSITION)}>
            <m.button
              type="button"
              onClick={approval.approve}
              aria-busy={approval.approving || undefined}
              {...tapMotion(reduceMotion)}
            >
              <PendingLabel pending={approval.pending} pendingText="承認中">
                {DESIGN_APPROVE_LABEL}
              </PendingLabel>
            </m.button>
          </Button>
          {design.redoable && (
            <Button
              asChild
              variant="outline"
              className={cn("relative", MOTION_BUTTON_TRANSITION)}
            >
              <m.button
                type="button"
                // 承認を送っている間は、やり直しを開かない。承認の結果で節が消えるため。
                aria-disabled={approval.approving || undefined}
                onClick={() => {
                  if (!approval.approving) onRedo();
                }}
                {...tapMotion(reduceMotion)}
              >
                {DESIGN_REDO_LABEL}
              </m.button>
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
