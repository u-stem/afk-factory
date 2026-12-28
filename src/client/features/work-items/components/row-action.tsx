import { Link } from "@tanstack/react-router";
import { ArrowUpRightIcon, ChevronRightIcon } from "lucide-react";

import { useOnPhone } from "@/client/components/phone-mode";
import type { NextAction } from "@/client/features/work-items/lib/next-action";
import { cn } from "@/client/lib/utils";

// どの形も同じ大きさにし、区切りの中で文字の左端と矢印の位置をそろえる。
const SHAPE =
  "flex w-full items-center justify-between gap-2 rounded-lg py-1 pr-2 pl-2.5 text-row-note font-medium whitespace-nowrap text-primary-text";

// 行全体を覆う題のリンクより上に重ねる、別の行き先のリンク。
const ABOVE_ROW =
  "relative z-10 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

// 行を押した先でするもの。行のリンクの中の文字で、押す先を増やさない。
function InsideRow({ id, label }: { id: string | undefined; label: string }) {
  return (
    <span id={id} className={SHAPE}>
      {label}
      <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
    </span>
  );
}

/**
 * 一覧の行の、次にすること。
 *
 * GitHub へ行くものだけを、地のあるボタンにする。行を押したときの行き先と違うためである。
 * 設定を直すものは、スマホでは、行を押した先の知らせ(`StallNotice`)に任せる。設定を変えられるのは、Mac の画面だけのため。
 * `id` は、題のリンクの説明に結ぶ。
 */
export function RowAction({
  id,
  action,
}: {
  id: string | undefined;
  action: NextAction;
}) {
  const onPhone = useOnPhone();
  const { label, target } = action;
  switch (target.kind) {
    case "github":
      return (
        <a
          id={id}
          href={target.url}
          target="_blank"
          rel="noreferrer"
          draggable={false}
          className={cn(
            SHAPE,
            ABOVE_ROW,
            "bg-primary/9 transition-colors hover:bg-primary/16 dark:bg-primary/15 dark:hover:bg-primary/25",
          )}
        >
          {label}
          <span className="sr-only">(新しいタブで開く)</span>
          <ArrowUpRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
        </a>
      );
    case "settings":
      return onPhone ? (
        <InsideRow id={id} label="Mac で直す" />
      ) : (
        <Link
          id={id}
          to="/products/$id/settings"
          params={{ id: target.settings.productId }}
          search={{ repository: target.settings.repository ?? undefined }}
          data-arrival-focus={`/products/${target.settings.productId}/settings`}
          draggable={false}
          className={cn(SHAPE, ABOVE_ROW, "hover:bg-primary/9")}
        >
          {label}
          <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
        </Link>
      );
    case "item":
      return <InsideRow id={id} label={label} />;
  }
}
