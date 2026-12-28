import { ChevronRightIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/client/lib/utils";

/** 区切りの行を囲む、一覧の箱。 */
export const LIST_BOX = "rounded-xl border border-border bg-card";

/** 押すと行を開閉する見出しの、今の状態と操作。 */
type Fold = {
  readonly open: boolean;
  /** 開く先の要素の `id`。`aria-controls` が指す。 */
  readonly bodyId: string;
  readonly onToggle: () => void;
};

/**
 * 一覧の区切りの見出し。アイコン、名前、行の数を並べる。タスクの一覧と、改善案の一覧が使う。
 *
 * 右には、見出しの名前に混ざらないよう、見出し(h2)の外に、添えるもの(`children`)を置く。
 *
 * @param id 見出しの `id`。区切りの名前(`aria-labelledby`)が指す。
 * @param accent アイコンに、アクセント色を付けるか。人が動くところだけに付ける。
 * @param count 行の数。省くと、数を言わない。
 * @param fold 渡すと、見出しを、行を開閉するボタンにする。
 */
export function ListSectionHeading({
  id,
  icon: Icon,
  label,
  accent = false,
  count,
  fold,
  children,
}: {
  id: string;
  icon: LucideIcon;
  label: string;
  accent?: boolean;
  count: number | undefined;
  fold?: Fold | undefined;
  children?: ReactNode;
}) {
  const content = (
    <>
      <Icon
        aria-hidden="true"
        className={cn("size-[15px] shrink-0", accent && "text-primary-text")}
      />
      {label}
      {count !== undefined && (
        <span className="font-medium text-muted-foreground tabular-nums">
          {count}
          <span className="sr-only">件</span>
        </span>
      )}
    </>
  );
  return (
    <div className="flex items-center gap-2.5 pb-2 text-note">
      <h2 id={id} className="flex shrink-0 font-semibold">
        {fold === undefined ? (
          <span className="flex items-center gap-[7px]">{content}</span>
        ) : (
          <button
            type="button"
            aria-expanded={fold.open}
            aria-controls={fold.bodyId}
            onClick={fold.onToggle}
            className="-mx-1.5 flex items-center gap-[7px] rounded-md px-1.5 py-0.5 outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {content}
            <ChevronRightIcon
              aria-hidden="true"
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground transition-transform",
                fold.open && "rotate-90",
              )}
            />
          </button>
        )}
      </h2>
      {children}
    </div>
  );
}
