import { ArrowDownIcon, ArrowRightIcon } from "lucide-react";

import { WrappedText } from "@/client/components/wrapped-text";
import type { ItemOverviewView } from "@/client/features/work-items/api/work-items-api";
import { OverviewFigure } from "@/client/features/work-items/components/overview-figure";
import { OverviewSection } from "@/client/features/work-items/components/overview-heading";
import { TextLines } from "@/client/features/work-items/components/text-lines";
import {
  DESIGN_OVERVIEW_TEXTS,
  ITEM_OVERVIEW_TEXTS as TEXTS,
} from "@/shared/gate-document-text";

// 作業の前と後を、左右に並べる。狭い幅では、上下に並べる。
function Change({ before, after }: Pick<ItemOverviewView, "before" | "after">) {
  return (
    <div className="grid items-stretch gap-2 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <div className="rounded-xl border bg-muted p-4">
        <p className="text-xs font-medium text-muted-foreground">
          {TEXTS.before}
        </p>
        <p className="mt-1 text-sm/6 text-pretty wrap-anywhere">
          <WrappedText text={before} />
        </p>
      </div>
      <span
        aria-hidden="true"
        className="flex items-center justify-center text-muted-foreground"
      >
        <ArrowRightIcon className="size-4 max-md:hidden" />
        <ArrowDownIcon className="size-4 md:hidden" />
      </span>
      <div className="rounded-xl border border-tone-main-line bg-tone-main-fill p-4">
        <p className="text-xs font-medium text-tone-main">{TEXTS.after}</p>
        <p className="mt-1 text-sm/6 text-pretty wrap-anywhere">
          <WrappedText text={after} />
        </p>
      </div>
    </div>
  );
}

function Lines({ title, items }: { title: string; items: readonly string[] }) {
  return (
    items.length > 0 && (
      <OverviewSection title={title}>
        <TextLines items={items} />
      </OverviewSection>
    )
  );
}

/**
 * 説明の要点。説明の全文を読まずに、何のための、どんな作業かをつかむための1ページである。
 *
 * 節の並びと見出しは、設計の要点と揃える。探す場所を、1回覚えれば済むようにするためである。
 * 設計の要点と違い、先頭に結論の大きい文は置かない。すぐ上のタスクの題と、同じ文が続くためである。
 * 書くことがない節は、見出しも出さない。どの文も、エージェントが書いた文なので、書かれたとおりの文字で出す。
 */
export function ItemOverviewContent({
  overview: { before, after, changes, figure, cautions, undecided, notDoing },
}: {
  overview: ItemOverviewView;
}) {
  return (
    <div className="space-y-9 pb-2">
      <Change before={before} after={after} />
      {(changes.length > 0 || figure !== null) && (
        <OverviewSection title={DESIGN_OVERVIEW_TEXTS.change}>
          <div className="space-y-5">
            {changes.length > 0 && <TextLines items={changes} />}
            {figure !== null && <OverviewFigure figure={figure} />}
          </div>
        </OverviewSection>
      )}
      <Lines title={DESIGN_OVERVIEW_TEXTS.cautions} items={cautions} />
      <Lines title={TEXTS.undecided} items={undecided} />
      <Lines title={DESIGN_OVERVIEW_TEXTS.notDoing} items={notDoing} />
    </div>
  );
}
