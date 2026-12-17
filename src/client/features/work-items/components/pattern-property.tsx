import { AnimatePresence } from "motion/react";

import { BelowFieldReveal } from "@/client/components/form-feedback";
import { Phrases } from "@/client/components/phrases";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { RevealedProperty } from "@/client/features/work-items/components/detail-property-row";
import { factoryChoiceNote } from "@/client/features/work-items/lib/work-item-pattern";
import { defaultPatternOf } from "@/shared/flow-pattern";
import {
  ATTRIBUTE_LABELS,
  preImplementationText,
} from "@/shared/work-item-labels";

/**
 * 「実装の前に」の行。種別の既定と違うパターンを選んだ項目だけに出す。値は、実装の前に書く文書の名前(「要件、設計」)である。既定のままの項目は、出すことがない。
 *
 * 編集で選び直すと、読み直しで現れるので、レビューの行と同じく高さごと出入りする。説明の文は足さない。
 * ファクトリーが選んだ項目には、値の下に、選んだことと理由の1行を、控えめな色で添える(`factoryChoiceNote`)。人が選んだ項目の行は、変わらない。
 * 理由はエージェントが書いた文で、Issue の文を写すことがある。Markdown にも HTML にもせず、文字として出す。
 * 文は、右の欄の幅いっぱいに出す(`footer`)。広い幅の値の列は、全角8文字ほどなので、理由が長いと、値の列では何行にもなるため。
 *
 * @param props `item` は、項目の種別、パターンと、それを選んだもの、理由。
 */
export function PatternProperty({
  item,
}: {
  item: Pick<
    WorkItemDetail,
    "kind" | "pattern" | "patternChosenBy" | "patternReason"
  >;
}) {
  const note = factoryChoiceNote(item);
  return (
    <AnimatePresence initial={false}>
      {item.pattern !== null &&
        item.pattern !== defaultPatternOf(item.kind) && (
          <RevealedProperty
            key="pattern"
            label={ATTRIBUTE_LABELS.pattern}
            footer={
              <BelowFieldReveal show={note !== undefined}>
                <p className="pb-1 text-pretty text-muted-foreground">
                  {note !== undefined && <Phrases text={note} />}
                </p>
              </BelowFieldReveal>
            }
          >
            <span className="flex min-w-0 text-pretty">
              <Phrases text={preImplementationText(item.pattern)} />
            </span>
          </RevealedProperty>
        )}
    </AnimatePresence>
  );
}
