import { Link } from "@tanstack/react-router";
import { LayoutGroup, m } from "motion/react";
import { useId } from "react";

import { SELECTION_SLIDE } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";

type ProductTab = "items" | "settings";

const TABS = [
  { tab: "items", label: "作業項目", to: "/products/$id" },
  { tab: "settings", label: "設定", to: "/products/$id/settings" },
] as const satisfies readonly {
  tab: ProductTab;
  label: string;
  to: string;
}[];

// タブの画面のパス。フォーカスの印(`data-arrival-focus`)の値に使う。
function tabPath(tab: ProductTab, productId: string): string {
  return tab === "items"
    ? `/products/${productId}`
    : `/products/${productId}/settings`;
}

/**
 * プロダクトのページの上に置くタブの並び。タブは、画面を移るリンクである。
 *
 * タブをまたいで残る、プロダクトのページの枠に置く。
 * 選ばれているタブの下線は、選んだタブへ滑って移る。
 * ほかのプロダクトのページへ移ったときは、画面の移動と同じく、下線を滑らせない。
 * そのときは枠ごと作り直される(`key`)ので、`LayoutGroup` の `id`(`useId`)も替わり、前の下線と結び付かない。
 * 選ばれているタブは、もう一方のタブから移ってきたときに、フォーカスを受ける。キーボードで、タブの並びから離れないようにするため。
 */
export function ProductTabs({
  productId,
  current,
}: {
  productId: string;
  current: ProductTab;
}) {
  // 下線の layoutId をこの部品の中に閉じ込める。ほかの部品の layoutId と取り合わないため。
  const layoutGroupId = useId();

  return (
    <LayoutGroup id={layoutGroupId}>
      <nav aria-label="プロダクト" className="border-b border-border">
        {/* 最初のタブの文字を、見出しの左端に揃えるため。押せる範囲と地は、その分だけ左へはみ出す。 */}
        <ul className="-mb-px -ml-3 flex gap-1">
          {TABS.map(({ tab, label, to }) => {
            const selected = tab === current;
            const other = tab === "items" ? "settings" : "items";
            return (
              <li key={tab}>
                <Link
                  to={to}
                  params={{ id: productId }}
                  // 既定の前方一致では、設定のタブを開いているときに「作業項目」も選ばれた扱いになるため、完全一致にする。
                  // `aria-current` は、ルーターが選ばれたリンクに付ける。
                  activeOptions={{ exact: true }}
                  data-arrival-focus={
                    selected ? tabPath(other, productId) : undefined
                  }
                  className={cn(
                    "group relative inline-flex h-10 items-center text-sm font-medium outline-none transition-colors",
                    selected
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {/* 地と焦点の輪は、タブの高さいっぱいではなく、文字の周りの角丸の面に出す。 */}
                  <span className="rounded-md px-3 py-1.5 transition-colors group-hover:bg-accent/60 group-focus-visible:ring-[3px] group-focus-visible:ring-ring/50 group-focus-visible:ring-inset">
                    {label}
                  </span>
                  {selected && (
                    <m.span
                      layoutId="product-tab-underline"
                      aria-hidden="true"
                      transition={SELECTION_SLIDE}
                      // 角の丸みは style に書く。className の値は、下線の伸び縮みで歪む。
                      style={{ borderRadius: 1 }}
                      className="pointer-events-none absolute inset-x-3 bottom-0 h-0.5 bg-foreground"
                    />
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </LayoutGroup>
  );
}
