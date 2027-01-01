import { useState } from "react";

import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";
import { FoldRow } from "@/client/features/work-items/components/fold-row";
import { ItemOverviewContent } from "@/client/features/work-items/components/item-overview-view";
import { MarkdownBody } from "@/client/features/work-items/components/markdown-body";
import { FULL_TEXT_LABELS } from "@/shared/gate-document-text";

const FULL_TEXT_ID = "item-description-full";

// 要点を出すか。全文を見せた後に要点が届いても、開き直すまでは全文のままにする。読んでいる文が、下へ動いて畳まれないようにするため。
// 説明を直すと、前の要点は消え、全文に戻る。
function useShownOverview(
  overview: WorkItemDetail["overview"],
): WorkItemDetail["overview"] {
  const [shownFull, setShownFull] = useState(false);
  if (overview === null && !shownFull) setShownFull(true);
  return shownFull ? null : overview;
}

/**
 * 説明のタブの本文。要点があれば、先頭に要点を出し、全文は畳む。なければ、全文を出す。
 *
 * 全文の前には、見出しを付けない。タブの名前が「説明」なので、同じ言葉が続くため。
 * 要点には、読み上げの利用者だけに届く見出しを付ける。部品の見出しの段が、画面の題から飛ばないようにするため。
 */
export function ItemDescription({
  description,
  overview,
}: Pick<WorkItemDetail, "description" | "overview">) {
  const shown = useShownOverview(overview);
  const [open, setOpen] = useState(false);
  if (description === "") {
    return (
      <p className="text-read text-muted-foreground">説明はありません。</p>
    );
  }
  if (shown === null) return <MarkdownBody source={description} />;
  return (
    <div className="space-y-7">
      <h2 className="sr-only">要点</h2>
      <ItemOverviewContent overview={shown} />
      <FoldRow
        text={FULL_TEXT_LABELS.description}
        open={open}
        bodyId={FULL_TEXT_ID}
        onToggle={() => setOpen(!open)}
      >
        <div className="pt-3">
          <MarkdownBody source={description} />
        </div>
      </FoldRow>
    </div>
  );
}
