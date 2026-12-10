import { type ReactNode, useId } from "react";

import { cn } from "@/client/lib/utils";

/**
 * 目次の1項目。`level` は、章が 1、章の中の節が 2。
 * `label` は、1行に収めて出す。長ければ、末尾を「…」で省く。
 */
export type OutlineItem = {
  readonly id: string;
  readonly level: 1 | 2;
  readonly label: ReactNode;
};

export type OutlineProps = {
  readonly items: readonly OutlineItem[];
  /** 今読んでいる項目の `id`。印を付ける。 */
  readonly current: string | null;
  /** 項目を押したときに呼ぶ。見出しへ移る処理は、呼ぶ側が持つ。 */
  readonly onSelect: (id: string) => void;
};

// 項目は、見出しへ移る操作であって、ページの移動ではないので、リンクではなくボタンにする。
// 印は、項目の左の細い線(`before`)で付ける。節は、文字も濃くする。太さは変えない。変えると、文字の幅が変わり、省く位置が動くため。
// 印は、滑らせず、すぐ移す。読んでいる見出しは、スクロールの間じゅう替わり続けるため。
export function OutlineList({ items, current, onSelect }: OutlineProps) {
  return (
    <ul>
      {items.map((item) => {
        const isCurrent = item.id === current;
        return (
          <li key={item.id}>
            <button
              type="button"
              aria-current={isCurrent ? "location" : undefined}
              onClick={() => onSelect(item.id)}
              className={cn(
                "relative flex w-full min-w-0 rounded-sm py-1 pr-1 text-left text-[13px]/5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                "before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full",
                item.level === 1 ? "pl-3 font-medium" : "pl-6",
                isCurrent && "before:bg-foreground",
                // 章は濃く、章の中の節は控えめにして、2段を見分ける。節は、読んでいる間だけ濃くなる。
                isCurrent || item.level === 1
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="min-w-0 truncate">{item.label}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * 目次。文書の章と節の見出しを並べ、押すと、その見出しへ移る。
 *
 * 右の欄に置く形。小さな名前「目次」を上に付ける。
 * 項目は、リンクではなくボタンで、URL を変えない(`scrollToHeading`)。
 * 今読んでいる項目には、`aria-current="location"` と、左の線を付ける。
 * 項目が長ければ、1行で切って「…」を付ける。全文は、見出しに出ている。
 */
export function Outline({
  items,
  current,
  onSelect,
  className,
}: OutlineProps & { readonly className?: string | undefined }) {
  const labelId = useId();
  return (
    <div className={className}>
      <p id={labelId} className="pl-3 text-[13px] text-muted-foreground">
        目次
      </p>
      <nav aria-labelledby={labelId} className="mt-1">
        <OutlineList items={items} current={current} onSelect={onSelect} />
      </nav>
    </div>
  );
}
