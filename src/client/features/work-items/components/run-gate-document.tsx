import { useId, useState } from "react";

import { GateDocumentRow } from "@/client/features/work-items/components/gate-document-view";
import { useDesignDisclosure } from "@/client/features/work-items/hooks/use-design-disclosure";
import { approvedTextOf } from "@/client/features/work-items/lib/gate-review";
import type { GateContent } from "@/shared/gate-review";

/**
 * 実行の回の中身に置く、要件か設計の行。開閉の状態だけを持つ。設計の分ける案のサブ項目の説明と、反証の反論の開閉も持つ(`useDesignDisclosure`)。
 *
 * 見た目は、`GateDocumentRow` が決める。開閉の状態は、保存しない。回の中身を畳むと、決め直す。
 * 人が承認した文書には、行に、承認した時刻を添える。
 *
 * @param props `document` と `content` は、実行の文書。`acceptanceCriteria` は、設計が前提にした要件の受け入れ条件(`criteriaOfDesign`)。`now` は、今の時刻(エポックからのミリ秒)。承認の日付を、今日なら省いて書くのに使う。
 */
export function RunGateDocument({
  acceptanceCriteria,
  now,
  ...document
}: GateContent & { acceptanceCriteria: readonly string[]; now: number }) {
  const bodyId = useId();
  const [open, setOpen] = useState(false);
  const disclosure = useDesignDisclosure();
  return (
    <GateDocumentRow
      {...document}
      approvedText={approvedTextOf(document.content, now)}
      bodyId={bodyId}
      open={open}
      onToggle={() => setOpen((current) => !current)}
      acceptanceCriteria={acceptanceCriteria}
      disclosure={disclosure}
    />
  );
}
