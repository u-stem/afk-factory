import { AnimatePresence } from "motion/react";

import { Phrases } from "@/client/components/phrases";
import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { RevealedProperty } from "@/client/features/work-items/components/detail-property-row";
import { PatternNote } from "@/client/features/work-items/components/pattern-note";
import { factoryChoiceNote } from "@/client/features/work-items/lib/work-item-pattern";
import { defaultPatternOf } from "@/shared/flow-pattern";
import {
  ATTRIBUTE_LABELS,
  preImplementationText,
} from "@/shared/work-item-labels";

/**
 * 「実装の前に」の行。種別の既定と違うパターンを選んだタスクだけに出す。値は、実装の前に書く文書の名前(「要件、設計」)である。既定のままのタスクは、出すことがない。
 *
 * 着手したら出さない。着手の後は、状況のタブの段階の並びが、要件と設計を言うため。
 * 編集で選び直すと、読み直しで現れるので、レビューの行と同じく高さごと出入りする。説明の文は足さない。
 * ファクトリーが選んだタスクには、値の下に、選んだことと理由の1行を、控えめな色で添える(`factoryChoiceNote`)。人が選んだタスクの行は、変わらない。
 * 理由はエージェントが書いた文で、Issue の文を写すことがある。Markdown にも HTML にもせず、文字として出す。
 * 文は、右の欄の幅いっぱいに出す(`note`)。広い幅の値の列は、全角8文字ほどなので、理由が長いと、値の列では何行にもなるため。
 *
 * @param props `item` は、タスクの種別、パターンと、それを選んだもの、理由。`beforeStart` は、まだ着手していないか。
 */
export function PatternProperty({
  item,
  beforeStart,
}: {
  item: Pick<
    WorkItemDetail,
    "kind" | "pattern" | "patternChosenBy" | "patternReason"
  >;
  beforeStart: boolean;
}) {
  const note = factoryChoiceNote(item);
  return (
    <AnimatePresence initial={false}>
      {beforeStart &&
        item.pattern !== null &&
        item.pattern !== defaultPatternOf(item.kind) && (
          <RevealedProperty
            key="pattern"
            label={ATTRIBUTE_LABELS.pattern}
            note={note === undefined ? undefined : <PatternNote note={note} />}
          >
            <span className="flex min-w-0 text-pretty">
              <Phrases text={preImplementationText(item.pattern)} />
            </span>
          </RevealedProperty>
        )}
    </AnimatePresence>
  );
}
