import { m, useIsPresent } from "motion/react";
import { useId } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { Button } from "@/client/components/ui/button";
import { GateDocumentContent } from "@/client/features/work-items/components/gate-document-view";
import { useGateApproval } from "@/client/features/work-items/hooks/use-gate-approval";
import { useSplitDisclosure } from "@/client/features/work-items/hooks/use-split-disclosure";
import { approvalEffectOf } from "@/client/features/work-items/lib/gate-review";
import { usePrefersReducedMotion } from "@/client/hooks/use-reduced-motion";
import { MOTION_BUTTON_TRANSITION, tapMotion } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import {
  approveLabelOf,
  GATE_DOCUMENT_TEXTS,
  REDO_FROM_REQUIREMENTS_TEXTS,
} from "@/shared/gate-document-text";
import type { Gate } from "@/shared/gate-review";

/**
 * 状況のタブの「要件の確認」「設計の確認」の節。要件か設計の門で止めた実行の文書を、開いて出し、最後に「この要件で進める」「この設計で進める」を置く。
 * 子に分ける案のある設計は、承認のボタンを「分けて進める」にする(`approveLabelOf`)。押すと、子を足して、項目は子の完了を待つ。
 *
 * 知らせの帯の下、回の並びの上に置く。知らせの帯には操作を置かない(docs/ui/detail.md の「知らせの帯」)。
 * 承認のボタンは、文書を読んでから押す順にするため、節の最後に置く。送るのは、画面が見せている文書の指紋である。
 * 押すと、承認して再開を求める。節は、読み直しで消え、回の「要件」「設計」の行に、承認した時刻が出る。
 * 決まっていない点があるときは、ボタンの上に、承認が文書の勧めを受け入れることになる1行を添える(`approvalEffectOf`)。
 * 直してほしい点があるときは、承認の隣の「要件をやり直す」「設計をやり直す」で、注文を添えて、文書を書き直させる(`GateRedoDialog`)。
 * このボタンは、やり直しの上限に達していれば(`content.redoable` が偽)、出さない。ボタンは、承認が主で、やり直しは副である。
 * 設計の確認には、要件が間違っていたときのために、いちばん控えめな「要件からやり直す」を添える。要件と設計を、続けて書き直させる。
 * このボタンは、頼めないとき(`onRedoFromRequirements` が undefined)は、出さない。
 * 文書を退けるときは、作業項目を中止する。
 * 出ていく間は、触れなくする(`inert`)。押したボタンが消える前に、フォーカスが行き場を失ったと分かるようにするため。
 *
 * @param props `itemId` は作業項目の ID。`gate` は、止めた実行と、その文書(`gateOf`)。`acceptanceCriteria` は、設計が前提にした要件の受け入れ条件(`criteriaOfDesign`)。`onRedo` は、「要件をやり直す」「設計をやり直す」を押したときに、ダイアログを開く関数。`onRedoFromRequirements` は、「要件からやり直す」を押したときに、ダイアログを開く関数。undefined のときは、その操作を出さない。
 */
export function GateReviewSection({
  itemId,
  gate,
  acceptanceCriteria,
  onRedo,
  onRedoFromRequirements,
}: {
  itemId: string;
  gate: Gate<{ readonly id: string }>;
  acceptanceCriteria: readonly string[];
  onRedo: () => void;
  onRedoFromRequirements: (() => void) | undefined;
}) {
  const headingId = useId();
  const present = useIsPresent();
  const reduceMotion = usePrefersReducedMotion();
  const texts = GATE_DOCUMENT_TEXTS[gate.document];
  const effect = approvalEffectOf(gate);
  const disclosure = useSplitDisclosure();
  const approval = useGateApproval(
    itemId,
    gate.run.id,
    gate.document,
    gate.content.digest,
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
        {texts.heading}
      </h2>
      <div className="mt-2">
        <GateDocumentContent
          {...gate}
          acceptanceCriteria={acceptanceCriteria}
          disclosure={disclosure}
        />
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
                {approveLabelOf(gate)}
              </PendingLabel>
            </m.button>
          </Button>
          {gate.content.redoable && (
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
                {texts.redoLabel}
              </m.button>
            </Button>
          )}
          {onRedoFromRequirements !== undefined && (
            <Button
              asChild
              variant="ghost"
              className={cn(
                "relative text-muted-foreground",
                MOTION_BUTTON_TRANSITION,
              )}
            >
              <m.button
                type="button"
                aria-disabled={approval.approving || undefined}
                onClick={() => {
                  if (!approval.approving) onRedoFromRequirements();
                }}
                {...tapMotion(reduceMotion)}
              >
                {REDO_FROM_REQUIREMENTS_TEXTS.label}
              </m.button>
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
