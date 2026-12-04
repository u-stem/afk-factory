import { Link, type LinkOptions, useRouter } from "@tanstack/react-router";
import { LayoutGroup } from "motion/react";
import { useId } from "react";

import { Phrases } from "@/client/components/phrases";
import { SelectionPill } from "@/client/features/work-items/components/selection-pill";
import type { WorkItemView } from "@/client/features/work-items/lib/work-item-views";
import { cn } from "@/client/lib/utils";

const LABELS = {
  unfinished: "未完了",
  done: "完了",
} as const satisfies Record<WorkItemView, string>;

const VIEWS = ["unfinished", "done"] as const satisfies readonly WorkItemView[];

/**
 * 作業項目の一覧の、未完了と完了を切り替える、並んだ2つのリンク。件数を添える。
 *
 * 全体の一覧と、プロダクトのページの作業項目のタブで使う。2つの表示をまたいで残る、表示の親のルートの部品に置く。
 * 形と選択の地は、種別の選択(`KindPicker`)とそろえ、選択の地は選んだ表示へ滑って移る。
 * 選ばれている表示は、もう一方の表示から移ってきたときに、フォーカスを受ける(ページのタブと同じ)。
 *
 * @param current 選ばれている表示。
 * @param counts 表示ごとの項目の数。
 * @param links 表示ごとの行き先。`linkOptions` で作る。
 */
export function WorkItemViewSwitch({
  current,
  counts,
  links,
}: {
  current: WorkItemView;
  counts: Readonly<Record<WorkItemView, number>>;
  links: Readonly<Record<WorkItemView, LinkOptions>>;
}) {
  const router = useRouter();
  // 地の layoutId をこの部品の中に閉じ込める。ほかのプロダクトのページへ移ったときは、枠ごと作り直されて名前も替わるので、地を滑らせない。
  const layoutGroupId = useId();

  return (
    <LayoutGroup id={layoutGroupId}>
      <nav aria-label="表示">
        <ul className="inline-flex gap-0.5 rounded-lg bg-muted p-0.5">
          {VIEWS.map((view) => {
            const selected = view === current;
            return (
              <li key={view}>
                <Link
                  {...links[view]}
                  // 完了の表示の件数(`?limit=`)が URL にあっても、選ばれた扱いにする。
                  activeOptions={{ exact: true, includeSearch: false }}
                  aria-current={selected ? "page" : undefined}
                  data-arrival-focus={
                    selected
                      ? router.buildLocation(
                          links[view === "done" ? "unfinished" : "done"],
                        ).pathname
                      : undefined
                  }
                  className={cn(
                    "relative isolate inline-flex h-8 items-center gap-1.5 rounded-md px-3.5 text-sm font-medium outline-none transition-[color] focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    selected
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {selected && (
                    <SelectionPill layoutId="work-item-view-selection" />
                  )}
                  <Phrases text={LABELS[view]} />
                  {/* 件数は名前より控えめにし、桁の幅をそろえる。読み上げでは「件」を添える。 */}
                  <span className="font-normal text-muted-foreground tabular-nums">
                    {counts[view]}
                    <span className="sr-only">件</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </LayoutGroup>
  );
}
